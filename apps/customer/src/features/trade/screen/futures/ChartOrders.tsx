import { useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react';
import { MenuAt, type MenuGroupSpec, type MenuItemSpec } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { pricePane, scaleWidthOf } from '../../../../shared/chart-overlay';
import { chartValue } from '../../../../shared/chart-value';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { useEventListener, useTimeout, useWhenSet } from '../../../../shared/outside';
import { samePrice, useTagRail, type ChartHost, type GripHandlers, type OrderTags, type TagRail } from '../../../charts';
import type { VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import { OutcomeLine, useVenueActions } from '../../venue/VenueKit';
import {
  chartOrderRefusal,
  DRAG_MIN_PX,
  isLineOrder,
  NOTE_CLASS,
  useChartWork,
  useOrderMove,
  type ChartNote,
} from '../desk/chart-order-move';
import { chartOrdersCopy } from '../desk/venue-chart-orders-copy';
import { VenueEditOrder } from '../desk/VenueOrderChanges';
import { useCancelOne } from './cancel-one';
import { ChartOrderMenu, menuRoom, olderFirst } from './ChartOrderMenu';
import { chartOrderMenuCopy } from './chart-orders-copy';
import { venuePriceAt } from './chart-price';
import type { ChartLayers } from './desk-parts';
import { useDeskView } from './desk-view';

type Side = 'buy' | 'sell';
type Drag = { order: VenueOrder; y: number; from: number; off: number };
type OpenMenu = { anchor: HTMLElement | { getBoundingClientRect: () => DOMRect }; ids: readonly string[]; price: string | null };

const LINE_REACH_PX = 4;
const MENU_REACH_PX = 10;
const CLICK_AFTER_DRAG_MS = 250;
const GOOD_NOTE_MS = 12_000;

interface Props {
  market: VenueMarket;
  markets: readonly VenueMarket[];
  status: VenueUp;
  owner: string;
  orders: readonly VenueOrder[];
  toTicket: ChartLayers['toTicket'];
  focusSize: () => void;
  onChanged: () => void;
}

export function ChartOrders(props: Props) {
  const rail = useTagRail();
  return rail ? <OnChart {...props} rail={rail} /> : null;
}

const idOf = (order: VenueOrder) => order.venueClientOrderId ?? '';
const pointAt = (x: number, y: number) => ({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });

function OnChart({ rail, market, markets, status, owner, orders, toTicket, focusSize, onChanged }: Props & { rail: TagRail }) {
  const { t } = chartOrderMenuCopy.useCopy();
  const { t: say } = chartOrdersCopy.useCopy();
  const { hideBalances } = useDeskView();
  const desktop = useAppProduct() === 'desktop';
  useSyncExternalStore(rail.subscribe, rail.said, rail.said);
  const host = rail.place?.host ?? null;
  const { run } = useVenueActions(owner);
  const chart = useChartWork(owner);
  const refusal = chartOrderRefusal(market, status.venue.displayName, say);
  const moving = useOrderMove(
    {
      market,
      owner,
      off: refusal,
      run,
      splits: () => status.replacesCarryBuilderFee === false,
      postOnly: status.replacedOrdersPostOnly === true,
      onChanged,
    },
    chart,
  );
  const drop = useCancelOne({ owner, markets, status, run, onDone: onChanged });
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragNow = useRef<Drag | null>(null);
  const [dropped, setDropped] = useState<{ id: string; price: string } | null>(null);
  const [menu, setMenu] = useState<(OpenMenu & { room: ReturnType<typeof menuRoom> }) | null>(null);
  const [changing, setChanging] = useState<VenueOrder | null>(null);
  const draggedAt = useRef(0);
  const toTheTicket = useRef(false);
  const openMenu = (next: OpenMenu) => {
    toTheTicket.current = false;
    setMenu({ ...next, room: host ? menuRoom(host, next.ids.length, next.price !== null) : undefined });
  };

  const live = hideBalances ? [] : orders.filter((order) => isLineOrder(order, market.symbol));
  const liveOf = (id: string) => live.find((order) => idOf(order) === id);
  const still = refusal === null && !chart.busy && moving.underway === null;
  const hold = (next: Drag | null) => {
    dragNow.current = next;
    setDrag(next);
  };
  useWhenSet(drag && !liveOf(idOf(drag.order)) ? drag : null, () => {
    hold(null);
    chart.setNote({ tone: 'bad', text: say('Move gone') });
  });
  const goodNote = chart.note?.tone === 'good' ? chart.note : null;
  useTimeout(() => chart.setNote(null), goodNote && GOOD_NOTE_MS, goodNote);
  const cancelled = drop.last?.answer.kind === 'outcome' && drop.last.answer.outcome.accepted ? drop.last : null;
  useTimeout(drop.forget, cancelled && GOOD_NOTE_MS, cancelled);

  const heightOf = (event: { clientY: number }) => (host ? event.clientY - host.element.getBoundingClientRect().top : 0);
  const priceAt = (y: number) => (host ? venuePriceAt(host.main.coordinateToPrice(y - pricePane(host).top), market) : null);
  const yIn = (chartHost: ChartHost, price: string) => chartHost.main.priceToCoordinate(chartValue(price));

  const take = (order: VenueOrder, event: { clientY: number }) => {
    const y = heightOf(event);
    const pane = host && pricePane(host);
    const line = host && yIn(host, order.price);
    const inView = pane !== null && line !== null && line >= 0 && line <= pane.height;
    const from = inView ? pane.top + line : y;
    chart.setNote(null);
    drop.forget();
    hold({ order, y: from, from, off: y - from });
  };
  const carry = (event: { clientY: number }) => {
    const held = dragNow.current;
    if (held) hold({ ...held, y: heightOf(event) - held.off });
  };
  const letGo = (event: { clientY: number; timeStamp: number }): boolean => {
    const held = dragNow.current;
    if (!held) return false;
    hold(null);
    const y = heightOf(event) - held.off;
    if (Math.abs(y - held.from) < DRAG_MIN_PX) return false;
    draggedAt.current = event.timeStamp;
    const to = priceAt(y);
    const order = liveOf(idOf(held.order));
    if (!order) chart.setNote({ tone: 'bad', text: say('Move gone') });
    else if (to) {
      setDropped({ id: idOf(order), price: to });
      moving.move(order, to);
    }
    return true;
  };
  const leave = () => hold(null);
  const hands = (id: string): GripHandlers => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      const order = liveOf(id);
      if (!order || !still || event.button > 0) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      take(order, event);
    },
    onPointerMove: carry,
    onPointerUp: letGo,
    onPointerCancel: leave,
    onLostPointerCapture: leave,
  });

  const near = (event: MouseEvent, reach: number): { order: VenueOrder; off: number }[] => {
    if (!host) return [];
    const { left, width } = host.element.getBoundingClientRect();
    if (event.clientX - left > width - scaleWidthOf(host.main)) return [];
    const pane = pricePane(host);
    const at = heightOf(event) - pane.top;
    if (at < 0 || at > pane.height) return [];
    return live
      .map((order) => ({ order, off: Math.abs(at - (yIn(host, order.price) ?? Number.POSITIVE_INFINITY)) }))
      .filter(({ off }) => off <= reach)
      .sort((a, b) => a.off - b.off || olderFirst(a.order, b.order));
  };
  const lineUnder = (event: PointerEvent): VenueOrder | null => {
    if (!host || !still || event.pointerType === 'touch') return null;
    if (['data-alert-line', 'data-drawing'].some((mark) => host.element.hasAttribute(mark))) return null;
    const [first, second] = near(event, LINE_REACH_PX);
    if (!first || (second && samePrice(first.order.price, second.order.price))) return null;
    const at = heightOf(event) - pricePane(host).top;
    const exits = Object.values(rail.exits?.grips ?? {}).map(({ price }) => Math.abs(at - (yIn(host, price) ?? Number.POSITIVE_INFINITY)));
    return exits.some((off) => off <= first.off) ? null : first.order;
  };
  const plot = live.length > 0 ? (host?.element ?? null) : null;
  const mine = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  useEventListener<PointerEvent>(
    plot,
    'pointerdown',
    (event) => {
      const order = event.button === 0 ? lineUnder(event) : null;
      if (!order) return;
      mine(event);
      plot?.setPointerCapture(event.pointerId);
      take(order, event);
    },
    true,
  );
  useEventListener<PointerEvent>(
    plot,
    'pointermove',
    (event) => {
      if (dragNow.current) {
        mine(event);
        carry(event);
      } else if (event.buttons === 0) plot?.toggleAttribute('data-order-line', lineUnder(event) !== null);
    },
    true,
  );
  useEventListener<PointerEvent>(
    plot,
    'pointerup',
    (event) => {
      const held = dragNow.current;
      if (!held) return;
      mine(event);
      if (!letGo(event)) openMenu({ anchor: pointAt(event.clientX, event.clientY), ids: [idOf(held.order)], price: null });
    },
    true,
  );
  useEventListener<PointerEvent>(plot, 'pointercancel', leave, true);
  useEventListener<KeyboardEvent>(
    drag && typeof window !== 'undefined' ? window : null,
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      leave();
    },
    true,
  );
  useEventListener<MouseEvent>(host?.element.parentElement, 'contextmenu', (event) => {
    const on = event.target instanceof Element ? event.target : null;
    if (!host || !on) return;
    const tag = on.closest('.chart-tag');
    if (!tag && !host.element.contains(on)) return;
    event.preventDefault();
    const y = heightOf(event) - pricePane(host).top;
    if (y < 0 || y > pricePane(host).height) return;
    const ids =
      tag instanceof HTMLElement ? (tag.dataset.orders?.split(' ') ?? []) : near(event, MENU_REACH_PX).map(({ order }) => idOf(order));
    openMenu({ anchor: pointAt(event.clientX, event.clientY), ids, price: tag ? null : priceAt(heightOf(event)) });
  });

  const fromLast = (ids: readonly string[]): readonly string[] => {
    const last = parseAmount(rail.place?.last() ?? '0');
    const off = ({ price }: VenueOrder) => {
      const away = parseAmount(price) - last;
      return away < 0n ? -away : away;
    };
    return ids
      .flatMap((id) => liveOf(id) ?? [])
      .sort((a, b) => Number(off(a) - off(b)) || olderFirst(a, b))
      .map(idOf);
  };
  const past = (side: Side, price: string): boolean => {
    const last = rail.place?.last();
    if (last === undefined) return false;
    return side === 'buy' ? parseAmount(price) > parseAmount(last) : parseAmount(price) < parseAmount(last);
  };
  const restingSide = (price: string): Side => (past('buy', price) ? 'sell' : 'buy');
  const start = (side: Side, price: string) => {
    toTheTicket.current = true;
    if (toTicket(side, { price, size: '', review: false }) !== false) focusSize();
  };
  const cancel = (order: VenueOrder) => {
    chart.setNote(null);
    drop.cancel(order);
  };
  const orderWords = (order: VenueOrder) =>
    t('Order title', {
      side: t(order.side === 'buy' ? 'Buy' : 'Sell'),
      size: displayAmount(order.remaining),
      base: market.baseAsset,
      price: displayAmount(order.price),
    });
  const orderTitle = (order: VenueOrder) =>
    [
      orderWords(order),
      ...(parseAmount(order.filled) > 0n ? [t('Order part', { filled: displayAmount(order.filled) })] : []),
      ...(order.reduceOnly ? [t('Order reduces')] : []),
    ].join(' · ');
  const orderGroup = (order: VenueOrder): MenuGroupSpec => ({
    key: idOf(order),
    title: orderTitle(order),
    items: [
      {
        key: 'change',
        label: t('Change'),
        disabled: refusal !== null,
        onSelect: () => setChanging(order),
        testId: 'chart-order-change',
      },
      { key: 'cancel', label: t('Cancel'), onSelect: () => cancel(order), testId: 'chart-order-cancel' },
    ],
  });
  const startItem = (side: Side, price: string): MenuItemSpec => ({
    key: `limit-${side}`,
    label: t(side === 'buy' ? 'Start buy' : 'Start sell'),
    ...(past(side, price) ? { hint: t('Start trades') } : {}),
    disabled: refusal !== null,
    onSelect: () => start(side, price),
    testId: `chart-start-${side}`,
  });
  const startGroup = (price: string): MenuGroupSpec => {
    const first = restingSide(price);
    return {
      key: 'start',
      title: refusal ?? t('Start title', { price: displayAmount(price) }),
      items: [startItem(first, price), startItem(first === 'buy' ? 'sell' : 'buy', price)],
    };
  };
  const atMenu = (menu?.ids ?? []).flatMap((id) => liveOf(id) ?? []);
  const groups = [...atMenu.map(orderGroup), ...(menu?.price ? [startGroup(menu.price)] : [])];

  const carried = drag && Math.abs(drag.y - drag.from) >= DRAG_MIN_PX ? drag : null;
  const kept = dropped && (chart.busy || moving.underway) ? dropped : null;
  const tags: OrderTags = {
    grips: new Map(still ? live.map((order) => [idOf(order), order.price]) : []),
    hands,
    draft: carried
      ? { id: idOf(carried.order), price: priceAt(carried.y) ?? '', y: carried.y, sending: false }
      : kept && { ...kept, y: null, sending: moving.sending },
    press: (ids, event) => {
      if (event.detail > 0 && event.timeStamp - draggedAt.current < CLICK_AFTER_DRAG_MS) return;
      openMenu({ anchor: event.currentTarget, ids: desktop ? fromLast(ids) : ids, price: null });
    },
    drop: (id) => {
      const order = liveOf(id);
      if (order) cancel(order);
    },
    start:
      refusal === null
        ? {
            words: (price) => t(restingSide(price) === 'buy' ? 'Start buy at' : 'Start sell at', { price: displayAmount(price) }),
            at: (price) => start(restingSide(price), price),
          }
        : null,
  };
  const note: ChartNote | null = moving.problem === null ? chart.note : { tone: 'bad', text: moving.problem };
  return (
    <>
      <div ref={(el) => (el ? rail.holdOrders(tags) : undefined)} className="chart-orders" data-testid="chart-orders">
        {moving.answers}
        {note && !moving.shown ? (
          <p className={NOTE_CLASS[note.tone]} role="status" data-testid="chart-orders-note" data-tone={note.tone} data-code={note.code}>
            {note.text}
          </p>
        ) : null}
        {drop.going ? (
          <p className="lt-note" role="status">
            {t('Cancelling', { order: orderWords(drop.going) })}
          </p>
        ) : drop.last ? (
          <div className="lt-note" data-testid="chart-cancel-answer">
            <p>{orderWords(drop.last.order)}</p>
            <OutcomeLine result={drop.last.answer} owner={owner} onSession={drop.again} />
          </div>
        ) : null}
        {drop.review}
      </div>
      {menu && groups.length > 0 && desktop ? (
        <ChartOrderMenu
          market={market}
          orders={atMenu}
          price={menu.price}
          refusal={refusal}
          onChange={setChanging}
          onCancel={cancel}
          onStart={start}
          room={menu.room}
          anchor={menu.anchor}
          finalFocus={() => !toTheTicket.current}
          onClose={() => setMenu(null)}
        />
      ) : menu && groups.length > 0 ? (
        <MenuAt
          anchor={menu.anchor}
          label={t('Menu name')}
          groups={groups}
          className="chart-order-menu"
          testId="chart-order-menu"
          finalFocus={() => !toTheTicket.current}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {changing ? (
        <VenueEditOrder
          key={idOf(changing)}
          order={changing}
          market={market}
          status={status}
          owner={owner}
          run={run}
          onDone={onChanged}
          onClose={() => setChanging(null)}
        />
      ) : null}
    </>
  );
}
