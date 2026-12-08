import {
  DESK_GRID_COLUMNS,
  DESK_LAYOUTS_HARD_MAX,
  DESK_PERP_ROWS,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { VENUE_ORDER_ID } from '../../../features/trade/orders/venue-orders-address';
import { activeLayout, createLayout, switchTo, withDesk, type Markets, type PerpLayouts } from './layouts';

/**
 * The desk's Orders place, from the address alone (so it opens again after a reload): `/trade/orders` (any of its views
 * and filters) is the Orders panel; `/trade/orders/<venue client order id>` is the panel with that order's side sheet.
 * Every other address, and an order id that isn't a venue order's, is no place of the desk's.
 */
export type OrdersPlace = { order: string | null } | null;

export function ordersPlaceOf(path: string): OrdersPlace {
  const pathname = new URL(path, 'http://desk.invalid').pathname.replace(/\/+$/, '');
  if (pathname === '/trade/orders') return { order: null };
  const match = /^\/trade\/orders\/([^/]+)$/.exec(pathname);
  if (!match) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
  return VENUE_ORDER_ID.test(id) ? { order: id } : null;
}

/** The Orders layout: the Orders panel across the desk, the order ticket (and its wallet) in the column at its end. */
export function ordersDesk(markets: Markets): DeskWorkspaceV2 {
  return {
    v: 2,
    columns: DESK_GRID_COLUMNS,
    panels: [
      { id: 'orders', type: 'orders', settings: {}, grid: { x: 0, y: 0, w: 19, h: DESK_PERP_ROWS } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 19, y: 0, w: 5, h: DESK_PERP_ROWS } },
    ],
    links: { members: { orders: 'green', order: 'green' }, groups: { green: { ...markets.desk } } },
  };
}

/** A layout that holds the Orders panel alone: no positions beside it, whose tabs would hold the open orders a second time. */
export const holdsOrders = (desk: DeskWorkspaceV2) =>
  desk.panels.some((panel) => panel.type === 'orders') && !desk.panels.some((panel) => panel.type === 'positions');

/**
 * The layouts with one holding the Orders panel shown, as pressing its tab does: the one shown when it holds it, else the
 * first that does, else a new Orders layout. With no room for another layout, the first that holds the panel at all.
 */
export function showingOrders(held: PerpLayouts, name: string, markets: Markets): PerpLayouts {
  if (holdsOrders(activeLayout(held).desk)) return held;
  const there = held.layouts.find((one) => holdsOrders(one.desk));
  if (there) return switchTo(held, there.id);
  if (held.layouts.length >= DESK_LAYOUTS_HARD_MAX) {
    const any = held.layouts.find((one) => one.desk.panels.some((panel) => panel.type === 'orders'));
    return any ? switchTo(held, any.id) : held;
  }
  const made = createLayout(held, 'scratch', name, markets);
  return typeof made === 'string' ? held : withDesk(made, ordersDesk(markets));
}

/** The layout the Orders place made (`ordersDesk`), known by its two panels; a layout a person built is never it. */
const isOrdersDesk = (desk: DeskWorkspaceV2) =>
  desk.panels.length === 2 &&
  desk.panels.some((panel) => panel.id === 'orders' && panel.type === 'orders') &&
  desk.panels.some((panel) => panel.id === 'order' && panel.type === 'order-entry');

/**
 * The desk's own address after the Orders place: the layout shown before it, else the first that doesn't hold the Orders
 * panel alone. The Orders layout is the orders address's place, so the desk's address never opens on it; a layout the
 * person built themselves stays shown.
 */
export function leavingOrders(held: PerpLayouts, before: string | null): PerpLayouts {
  if (!isOrdersDesk(activeLayout(held).desk)) return held;
  const back =
    held.layouts.find((one) => one.id === before && !holdsOrders(one.desk)) ?? held.layouts.find((one) => !holdsOrders(one.desk));
  return back ? switchTo(held, back.id) : held;
}
