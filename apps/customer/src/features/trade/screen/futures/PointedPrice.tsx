import { useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, ChartMark, ChartOverlay } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { useStreamedMarks } from '../../../../data';
import { useChartOverlay, type CrosshairPoint } from '../../../../shared/chart-overlay';
import { snappedPrice } from '../../../../shared/crosshair-snap';
import { observeResize, useEventListener } from '../../../../shared/outside';
import { ChartLookContext, dialogOverChart, pricePane, snapOf, type ChartOrderHost } from '../../../charts';
import type { VenueMarket } from '../../venue-api';
import { venuePriceAt } from './chart-price';
import type { PlacedLabel } from './label-rows';
import { pointedPlace, type PointedPlace, type TagSizes } from './pointed-place';
import './pointed-price.css';

export interface PointedAnswer {
  readonly tone: 'buy' | 'sell';
  readonly words: string;
  readonly net: string | null;
  /** What the words do when pressed, and a press on the chart itself. Null when there is only something to say. */
  readonly act: (() => void) | null;
  readonly also: { readonly words: string; readonly act: () => void } | null;
}

const PRESS_SLOP_PX = 3;
const OPEN_MENU = '[role="menu"], [role="listbox"], .lo-panel, .lo-flyover';
const inTheWay = (stage: Element | null): boolean =>
  !!stage?.querySelector('.db-bar') ||
  dialogOverChart() ||
  [...document.querySelectorAll(OPEN_MENU)].some((open) => open.getClientRects().length > 0);

/** The tags at the plot's edge for lines out of view: they were there first, so this one gives way. */
function edgeTags(plot: HTMLElement): PlacedLabel[] {
  const from = plot.getBoundingClientRect();
  return [...(plot.closest('.chart-body')?.querySelectorAll('.off-range-line:not([hidden])') ?? [])].map((tag) => {
    const box = tag.getBoundingClientRect();
    return { y: (box.top + box.bottom) / 2 - from.top, start: box.left - from.left, end: box.right - from.left };
  });
}

const JOINT = ' · ';

/** The words on two lines, parted at the joint that leaves the shorter pair. */
function foldedWords(words: string): readonly [string, string | null] {
  const parts = words.split(JOINT);
  const folds = parts.slice(1).map((_, i) => [parts.slice(0, i + 1).join(JOINT), parts.slice(i + 1).join(JOINT)] as const);
  const longest = (fold: readonly [string, string]) => Math.max(fold[0].length, fold[1].length);
  return (
    folds.reduce<readonly [string, string] | null>((best, one) => (best && longest(best) <= longest(one) ? best : one), null) ?? [
      words,
      null,
    ]
  );
}

interface Measured {
  readonly line: number;
  readonly folded: number;
  readonly also: number;
  readonly h: number;
  /** The height with two lines of words, once that has been drawn. */
  readonly foldedH: number | null;
}

/** What the tag measures in each shape, read from the one it is drawn in. */
function measured(tag: HTMLElement, was: Measured): Measured {
  const widthOf = (el: Element | null | undefined) => el?.getBoundingClientRect().width ?? 0;
  const words = tag.querySelector('.pp-text');
  const [head, joint, rest] = [0, 1, 2].map((part) => widthOf(words?.children[part])) as [number, number, number];
  const also = widthOf(tag.children[1]);
  const around = tag.offsetWidth - tag.clientWidth + widthOf(tag.children[0]) - widthOf(words) + also;
  const under = 'stacked' in tag.dataset ? (tag.children[1]?.getBoundingClientRect().height ?? 0) : 0;
  const height = 'folded' in tag.dataset ? { h: was.h, foldedH: tag.offsetHeight - under } : { h: tag.offsetHeight, foldedH: was.foldedH };
  const now = { line: around + head + joint + rest, folded: around + Math.max(head, rest), also, ...height };
  const moved = (['line', 'folded', 'also', 'h', 'foldedH'] as const).some((key) => Math.abs((now[key] ?? 0) - (was[key] ?? 0)) >= 1);
  return moved ? now : was;
}

function sizesOf({ line, folded, also, h, foldedH }: Measured): TagSizes {
  const two = folded < line ? (foldedH ?? 2 * h) : h;
  const alone = folded - also;
  return {
    line: { w: line, h },
    folded: { w: folded, h: two },
    // Without a second key there is nothing to put under the words.
    stacked: { w: Math.max(alone, also), h: also === 0 ? two : two + h },
    brief: { w: alone, h: two },
  };
}

interface At {
  readonly x: number;
  readonly y: number;
  readonly snapped: number | null;
}

/**
 * The tag beside the crosshair's bell that says what the price under the pointer would do. It belongs to a mouse on the
 * desktop: a finger pans, and an open drawing tool, menu or dialog keeps the press.
 */
export function PointedPrice({
  host,
  market,
  mark: read,
  off,
  taken,
  answer,
}: {
  host: ChartOrderHost;
  market: VenueMarket;
  mark: string | null;
  off: boolean;
  taken: readonly PlacedLabel[];
  answer: (price: string, mark: string | null) => PointedAnswer | null;
}) {
  const desktop = useAppProduct() === 'desktop';
  const look = useContext(ChartLookContext);
  const snap = snapOf(look, look.mode === 'line' || look.mode === 'area' ? 'line' : 'bars');
  const [streamed = null] = useStreamedMarks([market.symbol]);
  const [at, setAt] = useState<At | null>(null);
  const [size, setSize] = useState<Measured>({ line: 0, folded: 0, also: 0, h: 0, foldedH: null });
  const place = useRef<PointedPlace | null>(null);
  const byTouch = useRef(false);
  const held = useRef(false);
  const press = useRef<{ x: number; y: number; act: () => void } | null>(null);
  const shown = useRef<(() => void) | null>(null);
  const stage = host.element.parentElement;

  useChartOverlay(desktop ? host : null, {
    onCrosshair: (param: CrosshairPoint & { seriesData?: Map<unknown, unknown> }) => {
      if (!param.point) return;
      const pane = pricePane(host);
      const elsewhere = param.paneIndex !== undefined && param.paneIndex !== pane.index;
      if (elsewhere || byTouch.current || held.current || inTheWay(stage)) return setAt(null);
      setAt({ x: param.point.x, y: pane.top + param.point.y, snapped: snappedPrice(host.main, param, snap) });
    },
  });

  const letGo = () => {
    held.current = false;
    press.current = null;
  };
  const onPlot = ({ clientX, clientY }: PointerEvent) => {
    const plot = host.element.getBoundingClientRect();
    const pane = pricePane(host);
    const y = clientY - plot.top;
    return clientX - plot.left < plot.width - host.main.priceScale().width() && y >= pane.top && y <= pane.top + pane.height;
  };
  useEventListener<PointerEvent>(host.element, 'pointermove', (event) => {
    byTouch.current = event.pointerType === 'touch';
    if (!onPlot(event)) setAt(null);
  });
  useEventListener<PointerEvent>(host.element, 'pointerdown', (event) => {
    byTouch.current = event.pointerType === 'touch';
    const plain = event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
    const act = shown.current;
    press.current = plain && act && !byTouch.current && !inTheWay(stage) ? { x: event.clientX, y: event.clientY, act } : null;
    held.current = true;
  });
  useEventListener<PointerEvent>(window, 'pointermove', (event) => {
    const from = press.current;
    if (held.current && !(from && Math.hypot(event.clientX - from.x, event.clientY - from.y) <= PRESS_SLOP_PX)) {
      press.current = null;
      setAt(null);
    }
  });
  useEventListener(window, 'pointerup', () => {
    const act = press.current?.act;
    letGo();
    if (!act || inTheWay(stage)) return;
    setAt(null);
    act();
  });
  useEventListener(window, 'pointercancel', letGo);
  useEventListener(stage, 'pointerleave', () => setAt(null));

  const pane = pricePane(host);
  const rawPrice = at === null ? null : (at.snapped ?? host.main.coordinateToPrice(at.y - pane.top));
  const price = venuePriceAt(rawPrice, market);
  const said = !off && at !== null && price !== null ? answer(price, streamed ?? read) : null;
  const plotEnd = host.element.clientWidth - host.main.priceScale().width();
  const free =
    said === null || at === null
      ? null
      : pointedPlace({
          at,
          sizes: sizesOf(size),
          plotEnd,
          top: pane.top,
          bottom: pane.top + pane.height,
          taken: [...taken, ...edgeTags(host.element)],
          was: place.current,
        });
  place.current = free;
  const visible = free !== null;
  shown.current = visible ? (said?.act ?? null) : null;
  if (!stage || said === null || at === null || price === null) return null;

  const measure = (el: HTMLElement | null) => {
    if (!el) return;
    const readSize = () => setSize((was) => measured(el, was));
    readSize();
    return observeResize(el, readSize);
  };
  const run = (act: () => void) => () => {
    setAt(null);
    act();
  };
  const [head, rest] = foldedWords(said.words);
  const words = (
    <span className="pp-text">
      <span>{head}</span>
      {rest === null ? null : (
        <>
          <span className="pp-joint">{JOINT}</span>
          <span>{rest}</span>
        </>
      )}
    </span>
  );
  return createPortal(
    <ChartOverlay data-testid="pointed-price-overlay">
      <ChartMark
        kind="menu"
        className="pp-tag"
        y={(free?.y ?? at.y) - (free ? sizesOf(size)[free.shape].h : size.h) / 2}
        x={free?.x ?? 0}
        ref={measure}
        data-testid="pointed-price"
        data-side={said.tone}
        data-price={price}
        data-net={said.net ?? ''}
        data-folded={free && free.shape !== 'line' ? '' : undefined}
        data-stacked={free?.shape === 'stacked' ? '' : undefined}
        data-brief={free?.shape === 'brief' ? '' : undefined}
        data-hidden={visible ? undefined : ''}
      >
        {said.act ? (
          <Button tone="quiet" size="sm" tabIndex={-1} onClick={run(said.act)}>
            {words}
          </Button>
        ) : (
          <span className="pp-words">{words}</span>
        )}
        {said.also ? (
          <Button tone="quiet" size="sm" tabIndex={-1} onClick={run(said.also.act)}>
            {said.also.words}
          </Button>
        ) : null}
      </ChartMark>
    </ChartOverlay>,
    stage,
  );
}
