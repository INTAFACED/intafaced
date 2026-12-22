import { useRef, useState } from 'react';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import { PRICE_AXIS_TYPE, type ChartHost } from '../../../charts';
import { RIGHT_ROOM_PX, type ChartOrderLine } from '../chart/PriceChart';

const GAP_PX = 8;
const TAG_SIDES_PX = 1 + 2 * ((5 / 12) * PRICE_AXIS_TYPE);
const AT_REST_PX = 1.5;

interface DrawTarget {
  useMediaCoordinateSpace(draw: (scope: { context: CanvasRenderingContext2D }) => void): void;
}

export function roomFor(tags: readonly number[], plot: number): number {
  const widest = Math.max(0, ...tags);
  return Math.floor(Math.min(widest > 0 ? Math.max(RIGHT_ROOM_PX, Math.ceil(widest) + GAP_PX) : RIGHT_ROOM_PX, plot / 2));
}

function giveRoom({ chart, element }: ChartHost, room: number, showsRange: boolean): void {
  const time = chart.timeScale();
  const { barSpacing, rightOffsetPixels = RIGHT_ROOM_PX } = time.options();
  if (room === rightOffsetPixels) return;
  const at = time.scrollPosition();
  const atRest = Math.abs(at * barSpacing - rightOffsetPixels) < AT_REST_PX;
  const whole = showsRange && Math.abs(time.getVisibleLogicalRange()?.from ?? 1) < 1;
  element.parentElement?.style.setProperty('--pc-tag-room', `${room}px`);
  time.applyOptions({ rightOffsetPixels: room });
  if (!atRest) time.scrollToPosition(at, false);
  else if (whole) time.fitContent();
}

export function TagRoom({ host, lines, showsRange }: { host: ChartHost | null; lines: readonly ChartOrderLine[]; showsRange: boolean }) {
  const titles = useRef(new Map<string, number>());
  const atEdge = useRef({ lines: '', widest: 0 });
  const given = useRef<{ host: ChartHost; room: number } | null>(null);
  const widthOf = (title: string, context: CanvasRenderingContext2D, element: HTMLElement): number => {
    const known = titles.current.get(title);
    if (known !== undefined) return known;
    context.font = `${PRICE_AXIS_TYPE}px ${getComputedStyle(element).fontFamily}`;
    const width = context.measureText(title).width + TAG_SIDES_PX;
    titles.current.set(title, width);
    return width;
  };
  const measure = (target: DrawTarget) => {
    if (!host) return;
    const plot = host.element.clientWidth - host.main.priceScale().width();
    if (plot <= 0) return;
    const key = lines.map(({ side, price }) => `${side}${price}`).join();
    if (key !== atEdge.current.lines) atEdge.current = { lines: key, widest: 0 };
    const end = host.element.getBoundingClientRect().left + plot;
    const beyond = [...(host.element.closest('.chart-body')?.querySelectorAll<HTMLElement>('.off-range-line') ?? [])];
    if (beyond.length === 0) atEdge.current.widest = 0;
    for (const tag of beyond.filter((one) => !one.hidden))
      atEdge.current.widest = Math.max(atEdge.current.widest, end - tag.getBoundingClientRect().left);
    const drawn = host.main
      .getPane()
      .getSeries()
      .flatMap((series) => {
        const { lastValueVisible, title } = series.options();
        const own = lastValueVisible === true && typeof title === 'string' ? title : '';
        return [own, ...series.priceLines().map((line) => line.options().title ?? '')];
      })
      .filter((title) => title !== '');
    target.useMediaCoordinateSpace(({ context }) => {
      const room = roomFor([atEdge.current.widest, ...drawn.map((title) => widthOf(title, context, host.element))], plot);
      if (given.current?.host === host && given.current.room === room) return;
      given.current = { host, room };
      giveRoom(host, room, showsRange);
    });
  };
  const latest = useRef(measure);
  latest.current = measure;
  const [primitive] = useState(() => {
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: (target: DrawTarget) => latest.current(target) }) }];
    return { bind: () => undefined, updateAllViews: () => undefined, paneViews: () => views, priceAxisViews: () => [] };
  });
  useSeriesPrimitive(host?.main, null, primitive, { paint: () => undefined, scene: host });
  return null;
}
