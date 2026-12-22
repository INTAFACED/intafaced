import { useRef, useState } from 'react';
import type { Candle } from '../../../../data/types';
import { boxColours } from '../../../../shared/box-colours';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import { chartValue } from '../../../../shared/chart-value';
import { displayAmount } from '../../../../shared/money';
import { PRICE_AXIS_TYPE, pricePane, useTagRail, type ChartHost } from '../../../charts';
import { perpsChartCopy } from './chart-copy';
import { whenOrderTagsMove } from './OffRangeLines';
import { calloutOf, extremesIn, isUnderAny, markOf, type Box, type Extreme } from './view-extremes';

interface Target {
  useMediaCoordinateSpace(
    scope: (input: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void,
  ): void;
}
type Found = ReturnType<typeof extremesIn>;

const TAGS_OVER_THE_WORDS = '.lt-chart-mark, .off-range-line, .volume-line > *, .price-bell';
const TOOLS_OVER_THE_PLOT = '.lt-chart-mark:not(.chart-guest), .volume-line > *, .st-price-labels > *, .db-bar, #tv-attr-logo';
const CALLOUT_TYPE = 11;

function boxesOf(host: ChartHost, what: string): Box[] {
  const body = host.element.closest('.chart-body');
  if (!body) return [];
  const plot = host.element.getBoundingClientRect();
  const top = plot.top + pricePane(host).top;
  return [...body.querySelectorAll(what)].flatMap((el) => {
    const box = el.getBoundingClientRect();
    if (box.width === 0) return [];
    return [{ left: box.left - plot.left, right: box.right - plot.left, top: box.top - top, bottom: box.bottom - top }];
  });
}

function barsUnder({ chart, main }: ChartHost, bars: readonly Candle[], start: number, box: Box): boolean {
  const time = chart.timeScale();
  const [from, to] = [time.coordinateToLogical(box.left), time.coordinateToLogical(box.right)];
  if (from === null || to === null) return false;
  return bars.slice(Math.max(0, Math.floor(from) - start), Math.max(0, Math.ceil(to) - start + 1)).some((bar) => {
    const [top, bottom] = [main.priceToCoordinate(chartValue(bar.h)), main.priceToCoordinate(chartValue(bar.l))];
    return top !== null && bottom !== null && top < box.bottom && bottom > box.top;
  });
}

const seconds = (bar: Candle) => Math.floor(bar.t / 1000);

export function ViewExtremes({ host, bars }: { host: ChartHost | null; bars: readonly Candle[] }) {
  const { t } = perpsChartCopy.useCopy();
  const rail = useTagRail();
  const found = useRef<{ bars: readonly Candle[]; first: number; last: number; at: Found } | null>(null);
  const read = (): Found => {
    const scale = host?.chart.timeScale();
    const range = scale?.getVisibleLogicalRange();
    const start = bars[0] && scale ? scale.timeToIndex(seconds(bars[0])) : null;
    if (!range || start === null) return null;
    const [first, last] = [Math.ceil(range.from) - start, Math.floor(range.to) - start];
    const kept = found.current;
    if (kept?.bars === bars && kept.first === first && kept.last === last) return kept.at;
    found.current = { bars, first, last, at: extremesIn(bars, first, last) };
    return found.current.at;
  };
  const draw = (target: Target) => {
    if (!host) return;
    const at = read();
    const marks = at ? [at.high, at.low] : [];
    const tags =
      marks.length === 0
        ? []
        : rail
          ? [...boxesOf(host, TOOLS_OVER_THE_PLOT), ...(rail.boxes?.() ?? [])]
          : boxesOf(host, TAGS_OVER_THE_WORDS);
    const start = (bars[0] && host.chart.timeScale().timeToIndex(seconds(bars[0]))) ?? 0;
    const isFree = (box: Box) => !isUnderAny(box, tags) && !barsUnder(host, bars, start, box);
    const written: string[] = [];
    host.element.dataset.viewHigh = at?.high.price ?? '';
    host.element.dataset.viewLow = at?.low.price ?? '';
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const colour = boxColours(host.element)('--lit-text-2') || 'currentColor';
      const { fontFamily } = getComputedStyle(host.element);
      context.font = rail ? `480 ${CALLOUT_TYPE}px ${fontFamily}` : `${PRICE_AXIS_TYPE}px ${fontFamily}`;
      context.textBaseline = 'middle';
      context.strokeStyle = colour;
      context.fillStyle = colour;
      context.lineWidth = 1;
      marks.forEach((mark: Extreme, n) => {
        const x = host.chart.timeScale().timeToCoordinate(seconds(bars[mark.index]!));
        const y = host.main.priceToCoordinate(chartValue(mark.price));
        if (x === null || y === null || y < 0 || y > mediaSize.height) return;
        const words = t(n === 0 ? 'View high' : 'View low', { price: displayAmount(mark.price) });
        const width = context.measureText(words).width;
        if (rail) {
          const call = calloutOf({ x, y, outwards: n === 0 ? -1 : 1 }, { wide: width, tall: CALLOUT_TYPE }, mediaSize.width, isFree);
          if (!call) return;
          written.push([call.box.left, call.box.top, call.box.right, call.box.bottom].map(Math.round).join(' '));
          context.beginPath();
          context.moveTo(call.from, y);
          context.lineTo(call.to, call.y);
          context.stroke();
          context.fillText(words, call.text, call.y);
          return;
        }
        const place = markOf(x, width, mediaSize.width);
        const box = { left: place.text, right: place.text + width, top: y - PRICE_AXIS_TYPE / 2, bottom: y + PRICE_AXIS_TYPE / 2 };
        if (isUnderAny(box, tags)) return;
        written.push([box.left, box.top, box.right, box.bottom].map(Math.round).join(' '));
        context.beginPath();
        context.moveTo(place.from, y);
        context.lineTo(place.to, y);
        context.stroke();
        context.fillText(words, place.text, y);
      });
    });
    host.element.dataset.viewWords = written.join(',');
  };
  const latest = useRef(draw);
  latest.current = draw;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'normal', renderer: () => ({ draw: (target: Target) => latest.current(target) }) }];
    let redraw = () => undefined as void;
    return {
      attached: (param: { requestUpdate: () => void }) => void (redraw = param.requestUpdate),
      detached: () => void (redraw = () => undefined),
      bind: () => undefined,
      paint: () => redraw(),
      updateAllViews: () => undefined,
      paneViews: () => views,
      priceAxisViews: () => [],
    };
  });
  const unwatch = useRef<(() => void) | null>(null);
  useSeriesPrimitive(host?.main, host?.element, primitive, {
    paint: primitive.paint,
    scene: bars,
    onAttach: (element) => {
      unwatch.current = whenOrderTagsMove(element, primitive.paint);
    },
    onDetach: (element) => {
      unwatch.current?.();
      delete element.dataset.viewWords;
    },
  });
  return null;
}
