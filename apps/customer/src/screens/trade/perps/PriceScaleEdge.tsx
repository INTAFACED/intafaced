/**
 * The desk chart's price scale width, as the chart draws it, on the chart's frame as `--pc-scale-inline` (px), so the
 * order strip drawn over the plot ends before the scale's labels, however wide the market's prices make it (issue 12921:
 * at 1440 a BTC scale of 62,800.0 is wider than a fixed end, and the readout's figures ran under its labels). The
 * chart's own paint sets it, so it follows a new price, a zoom and a resize. It draws nothing.
 */
import { useRef, useState } from 'react';
import { useSeriesPrimitive, type AttachableSeries } from '../../../shared/chart-drawing';
import type { ChartSeries } from '../../charts/chart-host';

export interface PriceScaleEdgeHost {
  element: HTMLElement;
  main: AttachableSeries & Pick<ChartSeries, 'priceScale'>;
}

/** The chart's frame, which holds the order strip: the variable is set there. */
const FRAME = '.pdc-main';

export function PriceScaleEdge({ host }: { host: PriceScaleEdgeHost | null }) {
  return host ? <Edge host={host} /> : null;
}

function Edge({ host }: { host: PriceScaleEdgeHost }) {
  const place = () => {
    const frame = host.element.closest<HTMLElement>(FRAME);
    if (!frame) return;
    const width = host.main.priceScale().width();
    if (width > 0) frame.style.setProperty('--pc-scale-inline', `${width}px`);
    else frame.style.removeProperty('--pc-scale-inline');
  };
  const latest = useRef(place);
  latest.current = place;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current() }) }];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => [] };
  });
  useSeriesPrimitive(host.main, host.element, primitive, {
    paint: place,
    scene: host,
    onDetach: () => host.element.closest<HTMLElement>(FRAME)?.style.removeProperty('--pc-scale-inline'),
  });
  return null;
}
