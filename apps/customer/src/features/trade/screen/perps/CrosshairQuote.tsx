import { useRef, useState } from 'react';
import { pointerIn, pricePane, type CrosshairPoint } from '../../../../shared/chart-overlay';
import { useChartPart } from '../../../../shared/chart-part';
import type { ChartHost, TagRail } from '../../../charts';
import { AWAY, putAway, type TagLayer } from './tag-layer';

const SIDES_PX = 14;
const HALF_PX = 10;

interface Listening {
  host: ChartHost;
  follow: (param: CrosshairPoint) => void;
}

interface Props {
  host: ChartHost;
  layer: TagLayer;
  rail: TagRail;
  clock: (seconds: number) => string;
}

export function CrosshairQuote({ host, layer, rail, clock }: Props) {
  const price = useRef<HTMLSpanElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const [isHere] = useState(pointerIn);
  const say = (el: HTMLElement | null, words: string | null, left: number, top: number, wide: number) => {
    if (!el) return;
    putAway(el, words === null);
    if (words === null) return;
    if (el.firstChild) el.firstChild.nodeValue = words;
    else el.textContent = words;
    el.style.transform = `translate(${left}px, ${top}px)`;
    el.style.inlineSize = `${wide}px`;
  };
  const wideOf = (words: string) => Math.ceil(layer.letters(words, 'quote')) + SIDES_PX;
  const quoteAt = (y: number) => {
    const at = host.main.coordinateToPrice(y);
    if (at === null) return null;
    const words = host.main.priceFormatter().format(at);
    const spot = layer.quoteSpot(y, wideOf(words));
    return spot && { words, ...spot };
  };
  const follow = (param: CrosshairPoint) => {
    const { point } = param;
    if (!point || !isHere(param)) {
      layer.point(null);
      say(price.current, null, 0, 0, 0);
      say(time.current, null, 0, 0, 0);
      return;
    }
    const pane = pricePane(host);
    const onPrice = param.paneIndex === undefined || param.paneIndex === pane.index;
    const quote = onPrice ? quoteAt(point.y) : null;
    layer.point(quote ? point.y : null);
    say(price.current, quote?.words ?? null, quote?.left ?? 0, Math.round(pane.top + point.y) - HALF_PX, quote?.wide ?? 0);

    const scale = host.chart.timeScale();
    const x = param.time === undefined ? null : scale.timeToCoordinate(param.time);
    const plot = layer.now()?.plot ?? 0;
    const said = x === null || param.time === undefined ? null : clock(param.time);
    const wide = said === null ? 0 : wideOf(said);
    const left = Math.round(Math.min(Math.max((x ?? 0) - wide / 2, 0), Math.max(0, plot - wide)));
    const panes = host.chart.panes();
    const below = panes.reduce((sum, one) => sum + one.getHeight() + 1, 0);
    say(time.current, said, left, below + 1, wide);
  };
  const latest = useRef(follow);
  latest.current = follow;
  useChartPart<ChartHost, Listening>(host, host.symbol, {
    draw: (now, before) => {
      if (before) before.host.chart.unsubscribeCrosshairMove(before.follow);
      rail.boxes = now && layer.boxes;
      rail.quoteLeft = now && ((y) => quoteAt(y)?.left ?? null);
      if (!now) return null;
      const listening: Listening = { host: now, follow: (param) => latest.current(param) };
      now.chart.subscribeCrosshairMove(listening.follow);
      return listening;
    },
    erase: ({ host: had, follow: heard }) => {
      rail.boxes = null;
      rail.quoteLeft = null;
      had.chart.unsubscribeCrosshairMove(heard);
    },
  });
  return (
    <>
      <span ref={price} style={AWAY} className="chart-quote" data-testid="chart-quote-price" aria-hidden="true" />
      <span ref={time} style={AWAY} className="chart-quote" data-testid="chart-quote-time" aria-hidden="true" />
    </>
  );
}
