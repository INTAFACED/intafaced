import { useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Candle } from '../../../data/types';
import { useSeriesPrimitive, type AttachableSeries } from '../../../shared/chart-drawing';
import { boxColours } from '../../../shared/box-colours';
import { nextOpen } from '../../../shared/chart-intervals';
import type { ChartInterval } from '../../trade';
import { countdownText, countdownWords, secondsToClose, useClockSecond } from './candle-countdown';
import type { ChartApi, ChartSeries } from './chart-host';
import { ChartLookContext, showsCountdown } from './chart-look';
import { chartsCopy } from './copy';
import { stackLabels } from './label-stack';
import { LABEL_PX, latestPlace } from './latest-label';
import { axisLabelHeight, COUNTDOWN_UNDER_PX } from './tick-clearance';
import { scaleWidthOf } from '../../../shared/chart-overlay';
import { pricePane, type PricePaneHost } from './trading/ChartTrading';
import './candle-countdown.css';

type LabelledSeries = Pick<ChartSeries, 'dataByIndex' | 'priceToCoordinate' | 'options' | 'priceLines'>;

export interface CountdownHost {
  element: HTMLElement;
  chart: {
    options?(): Record<string, unknown>;
    panes(): ReadonlyArray<{ paneIndex(): number; getHeight(): number; getSeries(): readonly LabelledSeries[] }>;
    timeScale(): Pick<ReturnType<ChartApi['timeScale']>, 'getVisibleLogicalRange'>;
  };
  main: PricePaneHost['main'] & AttachableSeries & LabelledSeries & Pick<ChartSeries, 'priceScale'>;
}

interface CountdownProps {
  host: CountdownHost | null;
  bars: readonly Candle[];
  interval: ChartInterval;
  offsetMs: number;
  pinned?: boolean;
  worded?: boolean;
}

export function CandleCountdown({ host, bars, interval, offsetMs, pinned = false, worded = false }: CountdownProps) {
  const look = useContext(ChartLookContext);
  const newest = bars[bars.length - 1];
  return host && newest && showsCountdown(look) ? (
    <Countdown
      host={host}
      openMs={newest.t}
      stepMs={nextOpen(interval, newest.t) - newest.t}
      offsetMs={offsetMs}
      pin={pinned ? { price: newest.c, labelled: look.mainMarkers && look.mainPriceLabel } : null}
      textOf={worded ? countdownWords : countdownText}
    />
  ) : null;
}

interface Pin {
  price: string;
  labelled: boolean;
}

function lastPlace(host: CountdownHost, series: LabelledSeries): number | null {
  const range = host.chart.timeScale().getVisibleLogicalRange();
  const bar = range ? (series.dataByIndex(Math.ceil(range.to), -1) as { close?: number; value?: number } | null) : null;
  const price = bar?.close ?? bar?.value;
  return price === undefined ? null : series.priceToCoordinate(price);
}

function pricePlace(host: CountdownHost, pin: Pin | null): { y: number; off: boolean } | null {
  if (pin) return latestPlace(host, pin.price);
  const y = lastPlace(host, host.main);
  return y === null ? null : { y, off: y < 0 || y > pricePane(host).height };
}

const DEFAULT_PRICE_SCALE = 'right';

function labelPlace(host: CountdownHost, pin: Pin | null): { top: number; width: number } | null {
  const width = scaleWidthOf(host.main);
  const pane = pricePane(host);
  const price = pricePlace(host, pin);
  if (width === 0 || price === null || (price.off && !pin)) return null;
  const own = { at: price.y + COUNTDOWN_UNDER_PX, y: 0 };
  const scaleOf = (series: LabelledSeries) => series.options().priceScaleId ?? DEFAULT_PRICE_SCALE;
  const inPane = host.chart.panes().find((one) => one.paneIndex() === pane.index);
  const drawn = inPane?.getSeries().filter((one) => scaleOf(one) === scaleOf(host.main)) ?? [];
  const labels = [own];
  if (pin?.labelled && (price.off || !host.main.options().lastValueVisible)) labels.push({ at: price.y, y: 0 });
  for (const series of drawn.filter((one) => one.options().visible !== false)) {
    const last = series.options().lastValueVisible ? lastPlace(host, series) : null;
    if (last !== null) labels.push({ at: last, y: 0 });
    for (const line of series.priceLines()) {
      const { axisLabelVisible, price: at } = line.options();
      const y = axisLabelVisible ? series.priceToCoordinate(at) : null;
      if (y !== null) labels.push({ at: y, y: 0 });
    }
  }
  const centre = (drawn[0] ? lastPlace(host, drawn[0]) : null) ?? 0;
  stackLabels(labels, { height: pane.height, labelHeight: axisLabelHeight(host.chart), centre });
  return { top: pane.top + own.y - LABEL_PX / 2, width };
}

function Countdown({
  host,
  openMs,
  stepMs,
  offsetMs,
  pin,
  textOf,
}: {
  host: CountdownHost;
  openMs: number;
  stepMs: number;
  offsetMs: number;
  pin: Pin | null;
  textOf: (seconds: number) => string;
}) {
  const { t } = chartsCopy.useCopy();
  const clockMs = useClockSecond(offsetMs);
  const element = useRef<HTMLSpanElement>(null);
  const place = () => {
    const el = element.current;
    if (!el) return;
    const at = labelPlace(host, pin);
    el.hidden = at === null;
    if (!at) return;
    el.style.insetBlockStart = `${at.top}px`;
    el.style.inlineSize = `${at.width}px`;
    el.style.blockSize = `${LABEL_PX}px`;
    el.style.lineHeight = `${LABEL_PX}px`;
  };
  const latest = useRef({ place, host, pin });
  latest.current = { place, host, pin };
  const [primitive] = useState(() => {
    const blank = boxColours(host.element)('--lit-page');
    const price = () => pricePlace(latest.current.host, latest.current.pin)?.y ?? null;
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current.place() }) }];
    const slots = [
      {
        coordinate: () => (price() ?? 0) + COUNTDOWN_UNDER_PX,
        text: () => '00:00:00',
        textColor: () => blank,
        backColor: () => blank,
        visible: () => price() !== null,
        tickVisible: () => false,
      },
    ];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => slots };
  });
  useSeriesPrimitive(host.main, null, primitive, { paint: place, scene: host });
  const stage = host.element.parentElement;
  const time = textOf(secondsToClose(openMs, stepMs, clockMs));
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
