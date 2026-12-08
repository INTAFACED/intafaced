/**
 * The bell on the last price's label (S15): a key just inside the price scale, level with the label of the newest
 * bar, that opens the alert form with that bar's close filled in. It only opens the form: the
 * form's Save is the one send. The chart's own paint places it, so it moves with the label on a pan, a zoom and a new
 * price.
 */
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import type { Candle } from '../../../data/types';
import { useSeriesPrimitive, type AttachableSeries } from '../../../shared/chart-drawing';
import type { ChartSeries } from './chart-host';
import { chartsCopy } from './copy';
import { LABEL_PX, latestPlace } from './latest-label';
import { pricePane, type PricePaneHost } from './trading/ChartTrading';
import './price-bell.css';

/** The parts of the chart's host the bell reads. */
export interface PriceBellHost {
  element: HTMLElement;
  chart: PricePaneHost['chart'];
  main: PricePaneHost['main'] & AttachableSeries & Pick<ChartSeries, 'priceToCoordinate' | 'priceScale'>;
}

export function PriceBell({
  host,
  bars,
  onAlert,
}: {
  host: PriceBellHost | null;
  bars: readonly Candle[];
  /** Opens the alert form at this price. */
  onAlert: (price: string) => void;
}) {
  return host && bars.length > 0 ? <Bell_ host={host} bars={bars} onAlert={onAlert} /> : null;
}

function Bell_({ host, bars, onAlert }: { host: PriceBellHost; bars: readonly Candle[]; onAlert: (price: string) => void }) {
  const { t } = chartsCopy.useCopy();
  const element = useRef<HTMLSpanElement>(null);
  const newest = bars[bars.length - 1];
  const place = () => {
    const el = element.current;
    if (!el) return;
    const width = host.main.priceScale().width();
    const pane = pricePane(host);
    const at = newest ? latestPlace(host, newest.c) : null;
    el.hidden = width === 0 || at === null;
    if (el.hidden || at === null) return;
    el.style.insetBlockStart = `${pane.top + at.y - LABEL_PX / 2}px`;
    el.style.insetInlineEnd = `${width}px`;
    el.style.blockSize = `${LABEL_PX}px`;
  };
  const latest = useRef(place);
  latest.current = place;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current() }) }];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => [] };
  });
  useSeriesPrimitive(host.main, null, primitive, { paint: place, scene: host });
  const stage = host.element.parentElement;
  return stage
    ? createPortal(
        <span ref={element} hidden className="price-bell">
          <Button
            tone="bare"
            className="price-bell-key"
            aria-label={t('Alert at last price')}
            title={t('Alert at last price')}
            data-testid="price-bell"
            onClick={() => {
              if (newest) onAlert(newest.c);
            }}
          >
            <Bell size={12} aria-hidden />
          </Button>
        </span>,
        stage,
      )
    : null;
}
