/**
 * The countdown to the next candle, under the main market's price label on the price scale (the chart look's `countdown`,
 * off by default). It is an element of its own over the chart: its clock redraws it alone, never the chart, and asks for
 * nothing. The chart's own paint places it, so it moves with the label on a pan, a zoom and a new price.
 */
import { useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Candle } from '../../data/types';
import { useSeriesPrimitive, type AttachableSeries } from '../../shared/chart-drawing';
import { useNow } from '../../shared/outside';
import type { ChartInterval } from '../trade/chart/candles';
import { stepOf } from '../trade/chart/chart-data';
import { countdownText, secondsToClose } from './candle-countdown';
import type { ChartApi, ChartSeries } from './chart-host';
import { ChartLookContext, showsCountdown } from './chart-look';
import { chartsCopy } from './copy';
import { pricePane, type PricePaneHost } from './trading/ChartTrading';
import './candle-countdown.css';

/** The parts of the chart's host the countdown reads. */
export interface CountdownHost {
  element: HTMLElement;
  chart: PricePaneHost['chart'] & { timeScale(): Pick<ReturnType<ChartApi['timeScale']>, 'getVisibleLogicalRange'> };
  main: PricePaneHost['main'] & AttachableSeries & Pick<ChartSeries, 'priceScale' | 'dataByIndex' | 'priceToCoordinate'>;
}

interface CountdownProps {
  host: CountdownHost | null;
  bars: readonly Candle[];
  interval: ChartInterval;
  /** The clock the candles are read by, minus this device's, in ms. */
  offsetMs: number;
}

export function CandleCountdown({ host, bars, interval, offsetMs }: CountdownProps) {
  const look = useContext(ChartLookContext);
  const newest = bars[bars.length - 1];
  return host && newest && showsCountdown(look) ? (
    <Countdown host={host} openMs={newest.t} stepMs={stepOf(interval)} offsetMs={offsetMs} />
  ) : null;
}

/** Half the height of the library's price label at the chart's 12px type, and the countdown's own height. */
const LABEL_HALF_PX = 9;
const OWN_PX = 16;

/** The price label's place: the last bar in view's price, which is the one the library labels. Null when it draws none. */
function labelPlace(host: CountdownHost): { top: number; width: number } | null {
  const width = host.main.priceScale().width();
  const range = host.chart.timeScale().getVisibleLogicalRange();
  if (width === 0 || !range) return null;
  const bar = host.main.dataByIndex(Math.ceil(range.to), -1) as { close?: number; value?: number } | null;
  const price = bar?.close ?? bar?.value;
  const y = price === undefined ? null : host.main.priceToCoordinate(price);
  const pane = pricePane(host);
  if (y === null || y < 0 || y > pane.height) return null;
  const below = y + LABEL_HALF_PX;
  return { top: pane.top + (below + OWN_PX <= pane.height ? below : y - LABEL_HALF_PX - OWN_PX), width };
}

function Countdown({ host, openMs, stepMs, offsetMs }: { host: CountdownHost; openMs: number; stepMs: number; offsetMs: number }) {
  const { t } = chartsCopy.useCopy();
  const now = useNow(1000);
  const element = useRef<HTMLSpanElement>(null);
  const place = () => {
    const el = element.current;
    if (!el) return;
    const at = labelPlace(host);
    el.hidden = at === null;
    if (!at) return;
    el.style.insetBlockStart = `${at.top}px`;
    el.style.inlineSize = `${at.width}px`;
  };
  const latest = useRef(place);
  latest.current = place;
  const [primitive] = useState(() => {
    const view = { zOrder: () => 'top', renderer: () => ({ draw: () => latest.current() }) };
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => [view] };
  });
  useSeriesPrimitive(host.main, null, primitive, { paint: place, scene: host });
  const stage = host.element.parentElement;
  const time = countdownText(secondsToClose(openMs, stepMs, now + offsetMs));
  return stage
    ? createPortal(
        <span
          ref={element}
          hidden
          role="timer"
          aria-label={t('Candle closes in', { time })}
          className="candle-countdown lt-num"
          data-testid="candle-countdown"
        >
          {time}
        </span>,
        stage,
      )
    : null;
}
