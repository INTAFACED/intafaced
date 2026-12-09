/**
 * The person's lines priced outside the chart's view: Auto-scale fits the candles, never a resting order far from them
 * (a far order would flatten the candles), so such an order's line is drawn off the plot and its switches would change nothing
 * a person sees. Each one is named instead by a tag at the plot's top or bottom edge, on the side it lies, just inside
 * the price scale, with its words and its price, never on the label of a line drawn in view. The chart's own paint places the tags, so they follow a pan, a zoom and
 * a new price, and a line brought into view loses its tag. They only show: a tag takes no press.
 *
 * A line whose label would reach into the band kept clear at the plot's top (`--pc-clear-top`, where a wide room lays its
 * order strip) counts as above the view too: the chart hides it there, so it never runs through the strip's keys and
 * readout, and its tag names it under the band. Auto-scale keeps that band free of candles, not of a resting order priced
 * just above them (issue 12921: a sell at 61,167.08 over the candle readout).
 */
import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useSeriesPrimitive, type AttachableSeries } from '../../../../shared/chart-drawing';
import { chartValue } from '../../../../shared/chart-value';
import { displayAmount } from '../../../../shared/money';
import type { ChartSeries } from '../../../charts';
import { pricePane, type PricePaneHost } from '../../../charts';
import type { ChartOrderLine } from '../chart/PriceChart';
import { perpsChartCopy } from './chart-copy';
import './off-range-lines.css';

/** The parts of the chart's host the tags read. */
export interface OffRangeHost {
  element: HTMLElement;
  chart: PricePaneHost['chart'];
  main: PricePaneHost['main'] &
    AttachableSeries &
    Pick<ChartSeries, 'priceToCoordinate' | 'priceScale'> & { priceLines(): ReadonlyArray<DrawnLine> };
}

/** A line the chart draws (the library's price line), as far as the band reads and hides it. */
interface DrawnLine {
  options(): { price: number; axisLabelVisible: boolean; lineVisible?: boolean };
  applyOptions?(options: { lineVisible: boolean; axisLabelVisible: boolean }): void;
}

export type Edge = 'above' | 'below';

/** Half the height of a line's own label on the plot (the library's 12px type and its padding), and a little air. */
const LABEL_HALF_PX = 10;

/** Whether a line at `y` would draw its label into the band `clearTop` pixels tall at the plot's top. */
const inBand = (y: number | null, clearTop: number): boolean =>
  y !== null && Number.isFinite(y) && clearTop > 0 && y >= 0 && y - LABEL_HALF_PX < clearTop;

/**
 * Where a line at `y` (the price pane's own coordinate) lies: in view (null), above the plot or below it. A line in the
 * band kept clear at the top (`clearTop`) is above the view: the strip there covers it.
 */
export function edgeOf(y: number | null, height: number, clearTop = 0): Edge | null {
  if (y === null || !Number.isFinite(y) || height <= 0) return null;
  if (y < 0 || inBand(y, clearTop)) return 'above';
  if (y > height) return 'below';
  return null;
}
/** Air between a tag and the plot's edge, and between two tags. */
const GAP_PX = 4;
/** A tag's height before the browser has measured one (1.25rem at 16px). */
const TAG_PX = 20;

export interface Band {
  /** The price pane's height. */
  height: number;
  /** The band at the plot's top kept clear for the order strip. */
  clearTop: number;
  /** One tag's height. */
  tag: number;
}

/**
 * Where each of `count` tags at `edge` stands, as its top in the price pane's coordinates: the first nearest the edge,
 * each next one further in, skipping every place that would cover the label of a line in view (`taken`: their heights).
 * A tag with no room left in the pane is null and stays hidden.
 */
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

/** The band the room keeps clear at the plot's top (`--pc-clear-top`, in rem on the chart's element), in pixels. */
function clearTopOf(el: HTMLElement): number {
  const value = getComputedStyle(el).getPropertyValue('--pc-clear-top').trim();
  if (!value.endsWith('rem')) return 0;
  const px = parseFloat(value) * parseFloat(getComputedStyle(el.ownerDocument.documentElement).getPropertyValue('font-size'));
  return Number.isFinite(px) ? px : 0;
}

/**
 * The tags stand in the chart's frame from the first render, hidden until the chart paints and places them; with no
 * chart drawn yet (or none at all) they stay hidden.
 */
export function OffRangeLines({ host, lines }: { host: OffRangeHost | null; lines: readonly ChartOrderLine[] }) {
  const { t } = perpsChartCopy.useCopy();
  const tags = useRef<(HTMLSpanElement | null)[]>([]);
  // The lines hidden in the band, with how they were drawn before, given back once they leave it.
  const hidden = useRef(new WeakMap<DrawnLine, { lineVisible: boolean; axisLabelVisible: boolean }>());
  const place = () => {
    if (!host) return;
    const width = host.main.priceScale().width();
    const pane = pricePane(host);
    const chartBox = host.element.getBoundingClientRect();
    const clearTop = clearTopOf(host.element);
    const edges = lines.map((line) =>
      width > 0 ? edgeOf(host.main.priceToCoordinate(chartValue(line.price)), pane.height, clearTop) : null,
    );
    // The heights of the lines drawn in view: a tag never covers one's label. One of these lines in the band is hidden
    // there, as its tag names it, and shown again once a pan, a zoom or a new price takes it out (each a change of the
    // options only when it changes); a line with no tag here (an alert's) is never hidden.
    const tagged = new Set<number>(lines.map((line) => chartValue(line.price)));
    const taken: number[] = [];
    for (const priceLine of host.main.priceLines()) {
      const options = priceLine.options();
      const y = host.main.priceToCoordinate(options.price);
      const was = hidden.current.get(priceLine);
      if (width > 0 && tagged.has(options.price) && inBand(y, clearTop)) {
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
      if (y !== null && y >= 0 && y <= pane.height) taken.push(y);
    }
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
      // The frame the tag stands in may start above or before the chart: the tag is placed from the chart's own box.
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
  // Placed by the chart's own paint: every change of these lines changes the chart's price lines, which paints it again,
  // and a new chart places them at once. Never from a change of the lines alone: the chart may have just replaced the
  // series they would read (a reset of the chart's look), and a removed series can't be read.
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
