/**
 * The person's lines priced outside the chart's view: Auto-scale fits the candles, never a resting order far from them
 * (a far order would flatten the candles), so such an order's line is drawn off the plot and its switches would change nothing
 * a person sees. Each one is named instead by a tag at the plot's top or bottom edge, on the side it lies, just inside
 * the price scale, with its words and its price. The chart's own paint places the tags, so they follow a pan, a zoom and
 * a new price, and a line brought into view loses its tag. They only show: a tag takes no press.
 */
import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useSeriesPrimitive, type AttachableSeries } from '../../../shared/chart-drawing';
import { chartValue } from '../../../shared/chart-value';
import { displayAmount } from '../../../shared/money';
import type { ChartSeries } from '../../charts/chart-host';
import { pricePane, type PricePaneHost } from '../../charts/trading/ChartTrading';
import type { ChartOrderLine } from '../chart/PriceChart';
import { perpsChartCopy } from './chart-copy';
import './off-range-lines.css';

/** The parts of the chart's host the tags read. */
export interface OffRangeHost {
  element: HTMLElement;
  chart: PricePaneHost['chart'];
  main: PricePaneHost['main'] & AttachableSeries & Pick<ChartSeries, 'priceToCoordinate' | 'priceScale'>;
}

export type Edge = 'above' | 'below';

/** Where a line at `y` (the price pane's own coordinate) lies: in view (null), above the plot or below it. */
export function edgeOf(y: number | null, height: number): Edge | null {
  if (y === null || !Number.isFinite(y) || height <= 0) return null;
  if (y < 0) return 'above';
  if (y > height) return 'below';
  return null;
}

/**
 * The tags stand in the chart's frame from the first render, hidden until the chart paints and places them; with no
 * chart drawn yet (or none at all) they stay hidden.
 */
export function OffRangeLines({ host, lines }: { host: OffRangeHost | null; lines: readonly ChartOrderLine[] }) {
  const { t } = perpsChartCopy.useCopy();
  const tags = useRef<(HTMLSpanElement | null)[]>([]);
  const place = () => {
    if (!host) return;
    const width = host.main.priceScale().width();
    const pane = pricePane(host);
    const chartBox = host.element.getBoundingClientRect();
    const stacked: Record<Edge, number> = { above: 0, below: 0 };
    lines.forEach((line, n) => {
      const el = tags.current[n];
      if (!el) return;
      const edge = width > 0 ? edgeOf(host.main.priceToCoordinate(chartValue(line.price)), pane.height) : null;
      el.hidden = edge === null;
      if (edge === null) return;
      // The frame the tag stands in may start above or before the chart: the tag is placed from the chart's own box.
      const frame = (el.offsetParent ?? el.parentElement)?.getBoundingClientRect();
      const top = frame ? chartBox.top - frame.top : 0;
      const end = frame ? frame.right - chartBox.right : 0;
      el.dataset.edge = edge;
      // A second tag at the same edge stands under (or over) the first, never on it.
      el.style.setProperty('--orl-nth', String(stacked[edge]++));
      el.style.setProperty('--orl-pane-top', `${top + pane.top}px`);
      el.style.setProperty('--orl-pane-height', `${pane.height}px`);
      el.style.insetInlineEnd = `${end + width}px`;
    });
  };
  const latest = useRef(place);
  latest.current = place;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current() }) }];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => [] };
  });
  const key = lines.map((line) => `${line.price}:${line.title ?? ''}:${line.tone ?? line.side}`).join('|');
  useSeriesPrimitive(host?.main, null, primitive, { paint: place, scene: `${key}` });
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
