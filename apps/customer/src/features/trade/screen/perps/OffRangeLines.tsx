import { useSummit } from '../summit/summit-context';
import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { observeResize } from '../../../../shared/outside';
import { useSeriesPrimitive, type AttachableSeries } from '../../../../shared/chart-drawing';
import { clearTopOf } from '../../../../shared/chart-overlay';
import { chartValue } from '../../../../shared/chart-value';
import { priceAtTick } from '../../venue/own-step';
import type { ChartSeries } from '../../../charts';
import { PRICE_AXIS_TYPE, pricePane, type PricePaneHost, rowsBesideScale } from '../../../charts';
import type { ChartOrderLine } from '../chart/PriceChart';
import { chartOwnLabel } from '../futures/label-rows';
import { perpsChartCopy } from './chart-copy';
import { openBarOver } from './drawing-bar-room';
import './off-range-lines.css';

export interface OffRangeHost {
  element: HTMLElement;
  chart: PricePaneHost['chart'];
  main: PricePaneHost['main'] &
    AttachableSeries &
    Pick<ChartSeries, 'priceToCoordinate' | 'priceScale' | 'options' | 'lastValueData' | 'getPane'> & {
      priceLines(): ReadonlyArray<DrawnLine>;
    };
}

type SameObjectForOneLineAtEachCall = { price: number; axisLabelVisible: boolean; lineVisible?: boolean; title?: string };
export interface DrawnLine {
  options(): SameObjectForOneLineAtEachCall;
  applyOptions?(options: { lineVisible: boolean; axisLabelVisible: boolean }): void;
}

export type Edge = 'above' | 'below';

const LABEL_HALF_PX = 10;

const inBand = (y: number | null, clearTop: number): boolean =>
  y !== null && Number.isFinite(y) && clearTop > 0 && y >= 0 && y - LABEL_HALF_PX < clearTop;

export function edgeOf(y: number | null, height: number, clearTop = 0): Edge | null {
  if (y === null || !Number.isFinite(y) || height <= 0) return null;
  if (y < 0 || inBand(y, clearTop)) return 'above';
  if (y > height) return 'below';
  return null;
}
const GAP_PX = 4;
const TAG_PX = 20;

export interface Band {
  height: number;
  clearTop: number;
  tag: number;
  reach?: number;
}

export function tagPlaces(edge: Edge, count: number, band: Band, taken: readonly number[]): (number | null)[] {
  const step = band.tag + GAP_PX;
  const covers = (top: number) => taken.some((y) => y + LABEL_HALF_PX > top && y - LABEL_HALF_PX < top + band.tag);
  const places: (number | null)[] = [];
  let top = edge === 'above' ? band.clearTop + GAP_PX : band.height - GAP_PX - band.tag;
  const start = top;
  const inPane = (at: number) =>
    at >= band.clearTop && at + band.tag <= band.height && Math.abs(at - start) <= (band.reach ?? Number.POSITIVE_INFINITY);
  for (let n = 0; n < count; n++) {
    while (inPane(top) && covers(top)) top += edge === 'above' ? step : -step;
    places.push(inPane(top) ? top : null);
    top += edge === 'above' ? step : -step;
  }
  return places;
}

const OVER_THE_PLOT = '.lt-chart-mark:not(.pp-tag), .price-bell, .volume-line > *, #tv-attr-logo';
const OVERLAY_WATCH = '.lt-chart-mark:not(.pp-tag), .price-bell, .volume-line, #tv-attr-logo, .db-bar';
const WIDEST_TAG_PX = 280;
const EDGE_ROWS = 2;

const isOrderTag = (node: Node) => node instanceof Element && node.matches('.lt-chart-mark:not(.pp-tag)');
const touchesOverlay = (nodes: NodeList): boolean => {
  for (const node of nodes) {
    if (node instanceof Element && (node.matches(OVERLAY_WATCH) || node.querySelector(OVERLAY_WATCH) !== null)) return true;
  }
  return false;
};

export function whenOrderTagsMove(plot: HTMLElement, run: () => void): (() => void) | null {
  const body = plot.closest('.chart-body');
  if (!body) return null;
  const watch = new MutationObserver((changes) => {
    const moved = changes.some(({ target, addedNodes, removedNodes }) => [target, ...addedNodes, ...removedNodes].some(isOrderTag));
    if (moved && clearTopOf(plot) > 0) run();
  });
  watch.observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  return () => watch.disconnect();
}

export function OffRangeLines({
  host,
  lines,
  tick,
  countsDown = false,
}: {
  host: OffRangeHost | null;
  lines: readonly ChartOrderLine[];
  tick: string;
  countsDown?: boolean;
}) {
  const { t } = perpsChartCopy.useCopy();
  const summit = useSummit();
  const tags = useRef<(HTMLSpanElement | null)[]>([]);
  const lastTagState = useRef(new WeakMap<HTMLSpanElement, { hidden: boolean; edge: string; top: string; end: string }>());
  const hidden = useRef(new WeakMap<SameObjectForOneLineAtEachCall, { lineVisible: boolean; axisLabelVisible: boolean }>());
  const hiddenCount = useRef(0);
  const geom = useRef<{ host: OffRangeHost; clientWidth: number; bar: ReturnType<typeof openBarOver>; dirty: boolean } | null>(null);
  const lastSig = useRef<{ host: OffRangeHost; sig: string } | null>(null);
  const rowsOverThePlot = (paneTop: number, scaleWidth: number): number[] => {
    const plot = host?.element.getBoundingClientRect();
    const body = host?.element.closest('.chart-body');
    if (!plot || !body) return [];
    const shown = tags.current.flatMap((el) => (el && !el.hidden ? [el.getBoundingClientRect().left] : []));
    const end = plot.right - scaleWidth;
    const start = Math.min(end - WIDEST_TAG_PX, ...shown);
    return [...body.querySelectorAll(OVER_THE_PLOT)].flatMap((el) => {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.right <= start || box.left >= end) return [];
      const top = plot.top + paneTop;
      return [box.top - top + LABEL_HALF_PX, box.bottom - top - LABEL_HALF_PX];
    });
  };
  const place = () => {
    if (!host) return;
    if (lines.length === 0 && hiddenCount.current === 0) {
      lastSig.current = null;
      return;
    }
    const width = host.main.priceScale().width();
    const pane = pricePane(host);
    const cachedGeom = geom.current;
    const needsGeom = !cachedGeom || cachedGeom.host !== host || cachedGeom.dirty || cachedGeom.clientWidth === 0;
    const clientWidth = needsGeom ? host.element.clientWidth : cachedGeom.clientWidth;
    const bar = needsGeom ? openBarOver(host.element) : cachedGeom.bar;
    if (needsGeom) geom.current = { host, clientWidth, bar, dirty: false };
    const barReachesTags = bar !== null && bar.end > chartOwnLabel(0, clientWidth - width).start;
    const clearTop = Math.max(clearTopOf(host.element), barReachesTags ? bar.bottom - pane.top : 0);
    const lineCoords = lines.map((line) => (width > 0 ? host.main.priceToCoordinate(chartValue(line.price)) : null));
    const priceLines = host.main.priceLines();
    const priceLineCoords = priceLines.map((priceLine) => {
      const options = priceLine.options();
      const y = host.main.priceToCoordinate(options.price);
      return `${options.price}:${options.lineVisible === false ? 0 : 1}:${options.axisLabelVisible ? 1 : 0}:${y === null ? '' : Math.round(y * 10)}`;
    });
    const barSig = bar === null ? '' : `${Math.round(bar.top)},${Math.round(bar.bottom)},${Math.round(bar.start)},${Math.round(bar.end)}`;
    const sig = `${width}|${pane.top}|${pane.height}|${clearTop}|${clientWidth}|${barSig}|${countsDown ? 1 : 0}|${summit ? 1 : 0}|${lines.map((l, i) => `${l.price}:${lineCoords[i] === null ? '' : Math.round((lineCoords[i] ?? 0) * 10)}`).join(',')}|${priceLineCoords.join(',')}`;
    if (!needsGeom && lastSig.current?.host === host && lastSig.current.sig === sig) return;
    const edges = lineCoords.map((y) => (width > 0 ? edgeOf(y, pane.height, clearTop) : null));
    const tagged = new Set<number>(lines.map((line) => chartValue(line.price)));
    const taken: number[] = [];
    for (const priceLine of priceLines) {
      const options = priceLine.options();
      const y = host.main.priceToCoordinate(options.price);
      const was = hidden.current.get(options);
      const atEdge = summit ? edgeOf(y, pane.height, clearTop) !== null : inBand(y, clearTop);
      if (width > 0 && tagged.has(options.price) && atEdge) {
        const { lineVisible = true, axisLabelVisible } = options;
        if ((lineVisible || axisLabelVisible) && priceLine.applyOptions) {
          if (!was) hiddenCount.current += 1;
          hidden.current.set(options, { lineVisible, axisLabelVisible });
          priceLine.applyOptions({ lineVisible: false, axisLabelVisible: false });
        }
        continue;
      }
      if (was) {
        hidden.current.delete(options);
        hiddenCount.current = Math.max(0, hiddenCount.current - 1);
        priceLine.applyOptions?.(was);
      }
      if (!summit && y !== null && y >= 0 && y <= pane.height) taken.push(y);
    }
    const anyAtEdge = edges.some((edge) => edge !== null);
    if (!anyAtEdge) {
      lines.forEach((_, n) => {
        const el = tags.current[n];
        if (!el) return;
        const prev = lastTagState.current.get(el);
        if (!prev || !prev.hidden) {
          el.hidden = true;
          lastTagState.current.set(el, { hidden: true, edge: prev?.edge ?? '', top: prev?.top ?? '', end: prev?.end ?? '' });
        }
      });
      lastSig.current = { host, sig };
      return;
    }
    if (clearTop > 0) taken.push(...rowsOverThePlot(pane.top, width));
    if (summit && width > 0) taken.push(...rowsBesideScale(host.main, PRICE_AXIS_TYPE, countsDown));
    const tag = tags.current.find((el) => el && el.offsetHeight > 0)?.offsetHeight || TAG_PX;
    const band = { height: pane.height, clearTop, tag, reach: clearTop > 0 ? EDGE_ROWS * (tag + GAP_PX) : undefined };
    const placesFor = (edge: Edge) => {
      const count = edges.filter((e) => e === edge).length;
      const near = tagPlaces(edge, count, band, taken);
      return near.includes(null) ? tagPlaces(edge, count, { ...band, reach: undefined }, taken) : near;
    };
    const places: Record<Edge, (number | null)[]> = { above: placesFor('above'), below: placesFor('below') };
    const next: Record<Edge, number> = { above: 0, below: 0 };
    let chartBox: DOMRect | null = null;
    lines.forEach((_, n) => {
      const el = tags.current[n];
      if (!el) return;
      const edge = edges[n] ?? null;
      const at = edge === null ? null : (places[edge][next[edge]++] ?? null);
      const prev = lastTagState.current.get(el);
      if (edge === null || at === null) {
        if (!prev || !prev.hidden) {
          el.hidden = true;
          lastTagState.current.set(el, { hidden: true, edge: prev?.edge ?? '', top: prev?.top ?? '', end: prev?.end ?? '' });
        }
        return;
      }
      chartBox ??= host.element.getBoundingClientRect();
      const frame = (el.offsetParent ?? el.parentElement)?.getBoundingClientRect();
      const top = `${(frame ? chartBox.top - frame.top : 0) + pane.top + at}px`;
      const end = `${(frame ? frame.right - chartBox.right : 0) + width}px`;
      if (!prev || prev.hidden) el.hidden = false;
      if (!prev || prev.edge !== edge) el.dataset.edge = edge;
      if (!prev || prev.top !== top) el.style.insetBlockStart = top;
      if (!prev || prev.end !== end) el.style.insetInlineEnd = end;
      lastTagState.current.set(el, { hidden: false, edge, top, end });
    });
    lastSig.current = { host, sig };
  };
  const latest = useRef(place);
  latest.current = place;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current() }) }];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => [] };
  });
  const unwatch = useRef<(() => void) | null>(null);
  useSeriesPrimitive(host?.main, host?.element, primitive, {
    paint: () => {
      if (geom.current) geom.current.dirty = true;
      lastSig.current = null;
      place();
    },
    scene: host,
    onAttach: (element) => {
      const invalidate = () => {
        if (geom.current) geom.current.dirty = true;
        lastSig.current = null;
      };
      const stopResize = observeResize(element, () => {
        invalidate();
        latest.current();
      });
      const stopOrderTags = whenOrderTagsMove(element, () => {
        invalidate();
        latest.current();
      });
      const body = element.closest('.chart-body');
      let stopOverlays: (() => void) | null = null;
      if (body && typeof MutationObserver !== 'undefined') {
        const obs = new MutationObserver((changes) => {
          const hit = changes.some((c) =>
            c.type === 'childList'
              ? touchesOverlay(c.addedNodes) || touchesOverlay(c.removedNodes)
              : c.target instanceof Element && c.target.matches(OVERLAY_WATCH),
          );
          if (!hit) return;
          invalidate();
          latest.current();
        });
        obs.observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
        stopOverlays = () => obs.disconnect();
      }
      unwatch.current = () => {
        stopResize();
        stopOrderTags?.();
        stopOverlays?.();
      };
    },
    onDetach: () => {
      unwatch.current?.();
      geom.current = null;
      lastSig.current = null;
    },
  });
  return (
    <>
      {lines.map((line, n) => {
        const price = priceAtTick(line.price, tick);
        const title = line.title ?? t(line.side === 'buy' ? 'Side buy' : 'Side sell');
        return (
          <span
            key={n}
            ref={(el) => {
              tags.current[n] = el;
            }}
            hidden
            className="off-range-line"
            data-tone={line.tone ?? (line.side === 'buy' ? 'up' : 'down')}
            data-testid="chart-off-range-line"
            data-price={line.price}
          >
            <span className="off-range-arrow" data-dir="above" aria-hidden>
              <ArrowUp size={12} />
            </span>
            <span className="off-range-arrow" data-dir="below" aria-hidden>
              <ArrowDown size={12} />
            </span>
            <span className="sr-only" data-dir="above">
              {t('Line above view', { title, price })}
            </span>
            <span className="sr-only" data-dir="below">
              {t('Line below view', { title, price })}
            </span>
            <span aria-hidden>
              {title} · {price}
            </span>
          </span>
        );
      })}
    </>
  );
}
