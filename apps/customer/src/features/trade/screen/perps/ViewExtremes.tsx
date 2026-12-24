import { useRef, useState } from 'react';
import type { Candle } from '../../../../data/types';
import { boxColours, boxStyle } from '../../../../shared/box-colours';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import { chartValue } from '../../../../shared/chart-value';
import { displayAmount } from '../../../../shared/money';
import { observeResize } from '../../../../shared/outside';
import { PRICE_AXIS_TYPE, pricePane, type ChartHost } from '../../../charts';
import { perpsChartCopy } from './chart-copy';
import { whenOrderTagsMove } from './OffRangeLines';
import { extremesIn, isUnderAny, markOf, type Box, type Extreme } from './view-extremes';

interface Target {
  useMediaCoordinateSpace(
    scope: (input: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void,
  ): void;
}
type Found = ReturnType<typeof extremesIn>;

const TAGS_OVER_THE_WORDS = '.lt-chart-mark, .off-range-line, .volume-line > *, .price-bell';

function tagsOver(host: ChartHost): Box[] {
  const body = host.element.closest('.chart-body');
  if (!body) return [];
  const plot = host.element.getBoundingClientRect();
  const top = plot.top + pricePane(host).top;
  return [...body.querySelectorAll(TAGS_OVER_THE_WORDS)].flatMap((el) => {
    const box = el.getBoundingClientRect();
    if (box.width === 0) return [];
    return [{ left: box.left - plot.left, right: box.right - plot.left, top: box.top - top, bottom: box.bottom - top }];
  });
}

const seconds = (bar: Candle) => Math.floor(bar.t / 1000);

export function ViewExtremes({ host, bars }: { host: ChartHost | null; bars: readonly Candle[] }) {
  const { t } = perpsChartCopy.useCopy();
  const found = useRef<{ bars: readonly Candle[]; first: number; last: number; at: Found } | null>(null);
  const tagsCache = useRef<{ host: ChartHost; paneTop: number; dirty: boolean; boxes: Box[] } | null>(null);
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
    let tags: Box[] = [];
    if (marks.length > 0) {
      const paneTop = pricePane(host).top;
      const cached = tagsCache.current;
      if (cached && cached.host === host && cached.paneTop === paneTop && !cached.dirty) {
        tags = cached.boxes;
      } else {
        tags = tagsOver(host);
        tagsCache.current = { host, paneTop, dirty: false, boxes: tags };
      }
    }
    const written: string[] = [];
    const nextHigh = at?.high.price ?? '';
    const nextLow = at?.low.price ?? '';
    if (host.element.dataset.viewHigh !== nextHigh) host.element.dataset.viewHigh = nextHigh;
    if (host.element.dataset.viewLow !== nextLow) host.element.dataset.viewLow = nextLow;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const colour = boxColours(host.element)('--lit-text-2') || 'currentColor';
      context.font = `${PRICE_AXIS_TYPE}px ${boxStyle(host.element)('font-family')}`;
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
    const nextWords = written.join(',');
    if (host.element.dataset.viewWords !== nextWords) host.element.dataset.viewWords = nextWords;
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
      const invalidate = () => {
        if (tagsCache.current) tagsCache.current.dirty = true;
      };
      const stopTags = whenOrderTagsMove(element, () => {
        invalidate();
        primitive.paint();
      });
      const stopResize = observeResize(element, invalidate);
      const body = element.closest('.chart-body');
      let bodyWatch: MutationObserver | null = null;
      const touchesTag = (nodes: NodeList): boolean => {
        for (const node of nodes) {
          if (node instanceof Element && (node.matches(TAGS_OVER_THE_WORDS) || node.querySelector(TAGS_OVER_THE_WORDS) !== null))
            return true;
        }
        return false;
      };
      if (body && typeof MutationObserver !== 'undefined') {
        bodyWatch = new MutationObserver((changes) => {
          for (const c of changes) {
            if (c.type === 'childList') {
              if (touchesTag(c.addedNodes) || touchesTag(c.removedNodes)) {
                invalidate();
                return;
              }
              continue;
            }
            if (c.target instanceof Element && c.target.matches(TAGS_OVER_THE_WORDS)) {
              invalidate();
              return;
            }
          }
        });
        bodyWatch.observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'hidden', 'class'] });
      }
      unwatch.current = () => {
        stopTags?.();
        stopResize();
        bodyWatch?.disconnect();
        tagsCache.current = null;
      };
    },
    onDetach: (element) => {
      unwatch.current?.();
      delete element.dataset.viewWords;
    },
  });
  return null;
}
