import { useContext, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Candle } from '../../../data/types';
import { useSeriesPrimitive, type AttachableSeries } from '../../../shared/chart-drawing';
import { boxColours } from '../../../shared/box-colours';
import { nextOpen } from '../../../shared/chart-intervals';
import { useRunning } from '../../../shared/running';
import type { ChartInterval } from '../../trade';
import { countdownText, countdownWords, onEachSecond, secondsToClose } from './candle-countdown';
import type { ChartApi, ChartSeries } from './chart-host';
import { ChartLookContext, showsCountdown } from './chart-look';
import { chartsCopy } from './copy';
import { stackLabels } from './label-stack';
import { LABEL_PX, latestPlace } from './latest-label';
import { axisLabelHeight, COUNTDOWN_UNDER_PX } from './tick-clearance';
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
  const width = host.main.priceScale().width();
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
  const element = useRef<HTMLSpanElement>(null);
  const last = useRef<{ el: HTMLSpanElement; hidden: boolean; top: string; width: string; sized: boolean } | null>(null);
  const clockNow = () => Math.floor((Date.now() + offsetMs) / 1000) * 1000;
  const formatTime = () => textOf(secondsToClose(openMs, stepMs, clockNow()));
  const clockRef = useRef({ textOf, t });
  clockRef.current = { textOf, t };
  const clockRunner = useMemo(() => {
    let stop: (() => void) | null = null;
    const sync = () => {
      const el = element.current;
      if (!el) return;
      const now = Math.floor((Date.now() + offsetMs) / 1000) * 1000;
      const next = clockRef.current.textOf(secondsToClose(openMs, stepMs, now));
      const first = el.firstChild;
      if (first && first.nodeType === 3 && el.childNodes.length === 1) {
        if (first.nodeValue === next) return;
        first.nodeValue = next;
      } else {
        if (el.textContent === next) return;
        el.textContent = next;
      }
      el.setAttribute('aria-label', clockRef.current.t('Candle closes in', { time: next }));
    };
    return {
      start: () => {
        sync();
        stop = onEachSecond(offsetMs, sync);
      },
      stop: () => {
        stop?.();
        stop = null;
      },
    };
  }, [openMs, stepMs, offsetMs]);
  useRunning(clockRunner);
  const place = () => {
    const el = element.current;
    if (!el) return;
    const at = labelPlace(host, pin);
    const prev = last.current?.el === el ? last.current : null;
    if (!at) {
      if (!prev || !prev.hidden) {
        el.hidden = true;
        last.current = { el, hidden: true, top: prev?.top ?? '', width: prev?.width ?? '', sized: prev?.sized ?? false };
      }
      return;
    }
    const top = `${at.top}px`;
    const width = `${at.width}px`;
    if (!prev || prev.hidden) el.hidden = false;
    if (!prev || prev.top !== top) el.style.insetBlockStart = top;
    if (!prev || prev.width !== width) el.style.inlineSize = width;
    if (!prev || !prev.sized) {
      el.style.blockSize = `${LABEL_PX}px`;
      el.style.lineHeight = `${LABEL_PX}px`;
    }
    last.current = { el, hidden: false, top, width, sized: true };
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
  const time = formatTime();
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
