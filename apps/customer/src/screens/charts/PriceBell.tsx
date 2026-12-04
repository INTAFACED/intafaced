/**
 * The bell on the last price's label (S15): a key just inside the price scale, level with the label the library draws
 * for the last bar in view, that opens the alert form with that bar's close filled in. It only opens the form: the
 * form's Save is the one send. The chart's own paint places it, so it moves with the label on a pan, a zoom and a new
 * price, and hides while the label is off the pane.
 */
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import type { Candle } from '../../data/types';
import { useSeriesPrimitive, type AttachableSeries } from '../../shared/chart-drawing';
import type { ChartApi, ChartSeries } from './chart-host';
import { chartsCopy } from './copy';
import { pricePane, type PricePaneHost } from './trading/ChartTrading';
import './price-bell.css';

/** The parts of the chart's host the bell reads. */
export interface PriceBellHost {
  element: HTMLElement;
  chart: PricePaneHost['chart'] & { timeScale(): Pick<ReturnType<ChartApi['timeScale']>, 'getVisibleLogicalRange'> };
  main: PricePaneHost['main'] & AttachableSeries & Pick<ChartSeries, 'dataByIndex' | 'priceToCoordinate' | 'priceScale'>;
}

/** The library's price label at the chart's 12px type. */
const LABEL_PX = 17;

/** The last bar in view, as the library labels it: its time (epoch seconds) and its close; null with none. */
function lastInView(host: PriceBellHost): { time: number; close: number } | null {
  const range = host.chart.timeScale().getVisibleLogicalRange();
  const bar = range ? (host.main.dataByIndex(Math.ceil(range.to), -1) as { time?: number; close?: number; value?: number } | null) : null;
  const close = bar?.close ?? bar?.value;
  return bar?.time === undefined || close === undefined ? null : { time: bar.time, close };
}

/** The labelled bar's close as the venue sent it (a decimal string), found by its time among the chart's bars. */
export function labelledPrice(host: PriceBellHost, bars: readonly Candle[]): string | null {
  const last = lastInView(host);
  if (!last) return null;
  return bars.find((bar) => Math.floor(bar.t / 1000) === last.time)?.c ?? null;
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
  const place = () => {
    const el = element.current;
    if (!el) return;
    const width = host.main.priceScale().width();
    const pane = pricePane(host);
    const last = lastInView(host);
    const y = last ? host.main.priceToCoordinate(last.close) : null;
    el.hidden = width === 0 || y === null || y < 0 || y > pane.height;
    if (el.hidden || y === null) return;
    el.style.insetBlockStart = `${pane.top + y - LABEL_PX / 2}px`;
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
              const price = labelledPrice(host, bars) ?? bars[bars.length - 1]?.c;
              if (price) onAlert(price);
            }}
          >
            <Bell size={12} aria-hidden />
          </Button>
        </span>,
        stage,
      )
    : null;
}
