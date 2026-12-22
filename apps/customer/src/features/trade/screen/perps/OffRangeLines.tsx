import { useSummit } from '../summit/summit-context';
import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useSeriesPrimitive, type AttachableSeries } from '../../../../shared/chart-drawing';
import { chartValue } from '../../../../shared/chart-value';
import { displayAmount } from '../../../../shared/money';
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

interface DrawnLine {
  options(): { price: number; axisLabelVisible: boolean; lineVisible?: boolean; title?: string };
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
}

export function tagPlaces(edge: Edge, count: number, band: Band, taken: readonly number[]): (number | null)[] {
  const step = band.tag + GAP_PX;
  const covers = (top: number) => taken.some((y) => y + LABEL_HALF_PX > top && y - LABEL_HALF_PX < top + band.tag);
  const places: (number | null)[] = [];
  let top = edge === 'above' ? band.clearTop + GAP_PX : band.height - GAP_PX - band.tag;
  const inPane = (at: number) => at >= band.clearTop && at + band.tag <= band.height;
  for (let n = 0; n < count; n++) {
    while (inPane(top) && covers(top)) top += edge === 'above' ? step : -step;
    places.push(inPane(top) ? top : null);
    top += edge === 'above' ? step : -step;
  }
  return places;
}

function clearTopOf(el: HTMLElement): number {
  const value = getComputedStyle(el).getPropertyValue('--pc-clear-top').trim();
  if (!value.endsWith('rem')) return 0;
  const px = parseFloat(value) * parseFloat(getComputedStyle(el.ownerDocument.documentElement).getPropertyValue('font-size'));
  return Number.isFinite(px) ? px : 0;
}

export function OffRangeLines({
  host,
  lines,
  countsDown = false,
}: {
  host: OffRangeHost | null;
  lines: readonly ChartOrderLine[];
  countsDown?: boolean;
}) {
  const { t } = perpsChartCopy.useCopy();
  const summit = useSummit();
  const tags = useRef<(HTMLSpanElement | null)[]>([]);
  const hidden = useRef(new WeakMap<DrawnLine, { lineVisible: boolean; axisLabelVisible: boolean }>());
  const place = () => {
    if (!host) return;
    const width = host.main.priceScale().width();
    const pane = pricePane(host);
    const chartBox = host.element.getBoundingClientRect();
    const bar = openBarOver(host.element);
    const barReachesTags = bar !== null && bar.end > chartOwnLabel(0, host.element.clientWidth - width).start;
    const clearTop = Math.max(clearTopOf(host.element), barReachesTags ? bar.bottom - pane.top : 0);
    const edges = lines.map((line) =>
      width > 0 ? edgeOf(host.main.priceToCoordinate(chartValue(line.price)), pane.height, clearTop) : null,
    );
    const tagged = new Set<number>(lines.map((line) => chartValue(line.price)));
    const taken: number[] = [];
    for (const priceLine of host.main.priceLines()) {
      const options = priceLine.options();
      const y = host.main.priceToCoordinate(options.price);
      const was = hidden.current.get(priceLine);
      const atEdge = summit ? edgeOf(y, pane.height, clearTop) !== null : inBand(y, clearTop);
      if (width > 0 && tagged.has(options.price) && atEdge) {
        if (!was && priceLine.applyOptions) {
          hidden.current.set(priceLine, { lineVisible: options.lineVisible ?? true, axisLabelVisible: options.axisLabelVisible });
          priceLine.applyOptions({ lineVisible: false, axisLabelVisible: false });
        }
        continue;
      }
      if (was) {
        hidden.current.delete(priceLine);
        priceLine.applyOptions?.(was);
      }
      if (!summit && y !== null && y >= 0 && y <= pane.height) taken.push(y);
    }
    if (summit && width > 0) taken.push(...rowsBesideScale(host.main, PRICE_AXIS_TYPE, countsDown));
    const tag = tags.current.find((el) => el && el.offsetHeight > 0)?.offsetHeight || TAG_PX;
    const band = { height: pane.height, clearTop, tag };
    const places: Record<Edge, (number | null)[]> = {
      above: tagPlaces('above', edges.filter((e) => e === 'above').length, band, taken),
      below: tagPlaces('below', edges.filter((e) => e === 'below').length, band, taken),
    };
    const next: Record<Edge, number> = { above: 0, below: 0 };
    lines.forEach((_, n) => {
      const el = tags.current[n];
      if (!el) return;
      const edge = edges[n] ?? null;
      const at = edge === null ? null : (places[edge][next[edge]++] ?? null);
      el.hidden = edge === null || at === null;
      if (edge === null || at === null) return;
      const frame = (el.offsetParent ?? el.parentElement)?.getBoundingClientRect();
      const top = frame ? chartBox.top - frame.top : 0;
      const end = frame ? frame.right - chartBox.right : 0;
      el.dataset.edge = edge;
      el.style.insetBlockStart = `${top + pane.top + at}px`;
      el.style.insetInlineEnd = `${end + width}px`;
    });
  };
  const latest = useRef(place);
  latest.current = place;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current() }) }];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => [] };
  });
  useSeriesPrimitive(host?.main, null, primitive, { paint: place, scene: host });
  return (
    <>
      {lines.map((line, n) => {
        const price = displayAmount(line.price);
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
