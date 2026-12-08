import { venueOrdersCopy } from './venue-orders-copy';
// The orders panel's styles stay with the desk, where they were in the cascade; the panel loads when first drawn
import './orders.css';

/**
 * The venue orders address (`/trade/orders`): what the desk's frame, the route table and the orders place read of it
 * without the orders panel itself (VenueOrders.tsx), which loads when the panel is first drawn.
 */
export type VenueOrdersView = 'open' | 'history' | 'executions';
const VENUE_VIEWS: readonly VenueOrdersView[] = ['open', 'history', 'executions'];

/** A venue client order id (`0x` and 32 hex): the address `/trade/orders/<id>` of a venue order, never an engine order id. */
export const VENUE_ORDER_ID = /^0x[0-9a-f]{32}$/i;

/** The venue orders room's query params (`/trade/orders?product=venue&view=history&side=sell&status=filled`). */
export interface VenueHistoryParams {
  readonly view: VenueOrdersView;
  readonly side: string;
  readonly status: string;
  readonly origin: string;
  readonly label: string;
  /** Local calendar days, `YYYY-MM-DD`. */
  readonly from: string;
  readonly to: string;
  readonly size: string;
}

export function readVenueParams(search: string): VenueHistoryParams {
  const p = new URLSearchParams(search);
  const rawView = p.get('view');
  return {
    view: VENUE_VIEWS.includes(rawView as VenueOrdersView) ? (rawView as VenueOrdersView) : 'history',
    side: p.get('side') ?? '',
    status: p.get('status') ?? '',
    origin: p.get('origin') ?? '',
    label: p.get('label') ?? '',
    from: p.get('from') ?? '',
    to: p.get('to') ?? '',
    size: p.get('size') ?? '',
  };
}

/** The desk's title on the orders address: the view shown, as the orders page's own title was. */
export function useVenueOrdersTitle(path: string): string {
  const { t } = venueOrdersCopy.useCopy();
  const view = readVenueParams(new URL(path, location.origin).search).view;
  return view === 'open' ? t('viewOpen') : view === 'executions' ? t('viewExecutions') : t('historyTitle');
}
