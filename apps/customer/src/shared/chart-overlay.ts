import { useEffect, useRef, useState } from 'react';
import type { ChartValue } from './chart-value';
import { boxColours } from './box-colours';
import { observeResize } from './outside';

export interface CrosshairPoint {
  point?: { x: number; y: number };
  paneIndex?: number;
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
  };
  element: HTMLElement;
}

const SCALE_READ_MS = 1000;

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
      stopResize();
      window.clearInterval(timer);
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

export interface LevelInView {
  price: ChartValue;
  candlesKeep: number;
}

export function useChartPricesInView(host: OverlayHost | null, prices: readonly (ChartValue | LevelInView)[], key: string): void {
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

const HEADROOM = 1.12;

function rangeWith(bars: { minValue: number; maxValue: number }, levels: readonly LevelInView[]): { minValue: number; maxValue: number } {
  const beyond = (price: number) => Math.max(price - bars.maxValue, bars.minValue - price);
  const height = bars.maxValue - bars.minValue;
  let { minValue, maxValue } = bars;
  for (const { price, candlesKeep } of [...levels].sort((a, b) => a.candlesKeep - b.candlesKeep || beyond(a.price) - beyond(b.price))) {
    const low = Math.min(minValue, price);
    const high = Math.max(maxValue, price);
    if (height > 0 && height / ((high - low) * HEADROOM) < candlesKeep && high - low > maxValue - minValue) continue;
    minValue = low;
    maxValue = high;
  }
  return { minValue, maxValue };
}

export function takingIn(prices: readonly (number | LevelInView)[], under?: Provider): (original: () => Autoscale | null) => Autoscale {
  const always = prices.filter((one) => typeof one === 'number');
  const levels = prices.filter((one) => typeof one !== 'number');
  return (original) => {
    const base = under ? under(original) : original();
    const low = Math.min(...always, base?.priceRange?.minValue ?? Infinity);
    const high = Math.max(...always, base?.priceRange?.maxValue ?? -Infinity);
    if (low > high) return takingIn(levels.map((level) => level.price))(() => base);
    return { ...base, priceRange: rangeWith({ minValue: low, maxValue: high }, levels) };
  };
}

export function clearingTop(above: () => number): Provider {
  return (original) => {
    const base = original();
    const band = above();
    if (!base || !(band > 0)) return base;
    return { ...base, margins: { above: Math.max(band, base.margins?.above ?? 0), below: base.margins?.below ?? 0 } };
  };
}
