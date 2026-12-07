/**
 * The countdown to the next candle, under the main market's price label on the price scale, or in its place with the label off (the chart look's `countdown`,
 * off by default). It is an element of its own over the chart: its clock redraws it alone, never the chart, and asks for
 * nothing. The chart's own paint places it, so it moves with the label on a pan, a zoom and a new price. A blank label of its own in the library's stack keeps the
 * other prices on the scale clear of it.
 */
import { useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Candle } from '../../data/types';
import { useSeriesPrimitive, type AttachableSeries } from '../../shared/chart-drawing';
import { boxColours } from '../../shared/box-colours';
import { useNow } from '../../shared/outside';
import type { ChartInterval } from '../trade/chart/candles';
import { stepOf } from '../trade/chart/chart-data';
import { countdownText, secondsToClose } from './candle-countdown';
import type { ChartApi, ChartSeries } from './chart-host';
import { ChartLookContext, showsCountdown } from './chart-look';
import { chartsCopy } from './copy';
import { stackLabels } from './label-stack';
import { pricePane, type PricePaneHost } from './trading/ChartTrading';
import './candle-countdown.css';

type LabelledSeries = Pick<ChartSeries, 'dataByIndex' | 'priceToCoordinate' | 'options' | 'priceLines'>;

/** The parts of the chart's host the countdown reads. */
export interface CountdownHost {
  element: HTMLElement;
  chart: {
    panes(): ReadonlyArray<{ paneIndex(): number; getHeight(): number; getSeries(): readonly LabelledSeries[] }>;
    timeScale(): Pick<ReturnType<ChartApi['timeScale']>, 'getVisibleLogicalRange'>;
  };
  main: PricePaneHost['main'] & AttachableSeries & LabelledSeries & Pick<ChartSeries, 'priceScale'>;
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

/** The library's price label at the chart's 12px type: the type and 2.5px above and below it. */
const LABEL_PX = 17;
/** Just under the price label's own place, so the two are stacked one under the other. */
const UNDER_PX = 0.01;

/** The place of the last bar in view's price, which is the one the library labels; null with none. */
function lastPlace(host: CountdownHost, series: LabelledSeries): number | null {
  const range = host.chart.timeScale().getVisibleLogicalRange();
  const bar = range ? (series.dataByIndex(Math.ceil(range.to), -1) as { close?: number; value?: number } | null) : null;
  const price = bar?.close ?? bar?.value;
  return price === undefined ? null : series.priceToCoordinate(price);
}

const DEFAULT_PRICE_SCALE = 'right';

/** Where the countdown's own label is drawn among the price scale's; null when the chart draws no price label. */
function labelPlace(host: CountdownHost): { top: number; width: number } | null {
  const width = host.main.priceScale().width();
  const pane = pricePane(host);
  const price = lastPlace(host, host.main);
  if (width === 0 || price === null || price < 0 || price > pane.height) return null;
  const own = { at: price + UNDER_PX, y: 0 };
  const scaleOf = (series: LabelledSeries) => series.options().priceScaleId ?? DEFAULT_PRICE_SCALE;
  const inPane = host.chart.panes().find((one) => one.paneIndex() === pane.index);
  const drawn = inPane?.getSeries().filter((one) => scaleOf(one) === scaleOf(host.main)) ?? [];
  const labels = [own];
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
  stackLabels(labels, { height: pane.height, labelHeight: LABEL_PX, centre });
  return { top: pane.top + own.y - LABEL_PX / 2, width };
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
    el.style.blockSize = `${LABEL_PX}px`;
    el.style.lineHeight = `${LABEL_PX}px`;
  };
  const latest = useRef({ place, host });
  latest.current = { place, host };
  const [primitive] = useState(() => {
    const blank = boxColours(host.element)('--lit-page');
    const price = () => lastPlace(latest.current.host, latest.current.host.main);
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: () => latest.current.place() }) }];
    const slots = [
      {
        coordinate: () => (price() ?? 0) + UNDER_PX,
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
