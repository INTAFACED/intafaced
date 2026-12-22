import { useRef, useState } from 'react';
import { useSeriesPrimitive, type AttachableSeries } from '../../../../shared/chart-drawing';
import { scaleWidthOf } from '../../../../shared/chart-overlay';
import type { ChartSeries } from '../../../charts';

export interface PriceScaleEdgeHost {
  element: HTMLElement;
  main: AttachableSeries & Pick<ChartSeries, 'priceScale'>;
}

const FRAME = '.pdc-main';

export function PriceScaleEdge({ host }: { host: PriceScaleEdgeHost | null }) {
  return host ? <Edge host={host} /> : null;
}

function Edge({ host }: { host: PriceScaleEdgeHost }) {
  const place = () => {
    const frame = host.element.closest<HTMLElement>(FRAME);
    if (!frame) return;
    const width = scaleWidthOf(host.main);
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
