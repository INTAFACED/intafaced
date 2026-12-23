import { useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import type { Candle } from '../../../data/types';
import { useSeriesPrimitive, type AttachableSeries } from '../../../shared/chart-drawing';
import type { ChartSeries } from './chart-host';
import { ChartLookContext, showsCountdown } from './chart-look';
import { chartsCopy } from './copy';
import { PRICE_AXIS_TYPE, stackedPriceRows } from './tick-clearance';
import { LABEL_PX, latestPlace } from './latest-label';
import { pricePane, type PricePaneHost } from './trading/ChartTrading';
import './price-bell.css';

export interface PriceBellHost {
  element: HTMLElement;
  chart: PricePaneHost['chart'];
  main: PricePaneHost['main'] & AttachableSeries & Pick<ChartSeries, 'priceToCoordinate' | 'priceScale' | 'priceLines'>;
}

export function PriceBell({
  host,
  bars,
  onAlert,
}: {
  host: PriceBellHost | null;
  bars: readonly Candle[];
  onAlert: (price: string) => void;
}) {
  return host && bars.length > 0 ? <Bell_ host={host} bars={bars} onAlert={onAlert} /> : null;
}

function Bell_({ host, bars, onAlert }: { host: PriceBellHost; bars: readonly Candle[]; onAlert: (price: string) => void }) {
  const { t } = chartsCopy.useCopy();
  const countdown = showsCountdown(useContext(ChartLookContext));
  const element = useRef<HTMLSpanElement>(null);
  const last = useRef<{ el: HTMLSpanElement; hidden: boolean; top: string; end: string; sized: boolean } | null>(null);
  const newest = bars[bars.length - 1];
  const place = () => {
    const el = element.current;
    if (!el) return;
    const width = host.main.priceScale().width();
    const pane = pricePane(host);
    const at = newest ? latestPlace(host, newest.c) : null;
    const hidden = width === 0 || at === null;
    const prev = last.current?.el === el ? last.current : null;
    if (hidden || at === null) {
      if (!prev || !prev.hidden) {
        el.hidden = true;
        last.current = { el, hidden: true, top: prev?.top ?? '', end: prev?.end ?? '', sized: prev?.sized ?? false };
      }
      return;
    }
    const [row = at.y] = stackedPriceRows(host.main, at.y, pane.height, PRICE_AXIS_TYPE, countdown);
    const top = `${pane.top + row - LABEL_PX / 2}px`;
    const end = `${width}px`;
    if (!prev || prev.hidden) el.hidden = false;
    if (!prev || prev.top !== top) el.style.insetBlockStart = top;
    if (!prev || prev.end !== end) el.style.insetInlineEnd = end;
    if (!prev || !prev.sized) el.style.blockSize = `${LABEL_PX}px`;
    last.current = { el, hidden: false, top, end, sized: true };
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
