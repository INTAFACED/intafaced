import { venueOrdersCopy } from './venue-orders-copy';
import './orders.css';

export type VenueOrdersView = 'open' | 'history' | 'executions';
const VENUE_VIEWS: readonly VenueOrdersView[] = ['open', 'history', 'executions'];

export const VENUE_ORDER_ID = /^0x[0-9a-f]{32}$/i;

export interface VenueHistoryParams {
  readonly view: VenueOrdersView;
  readonly side: string;
  readonly status: string;
  readonly origin: string;
  readonly label: string;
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

export function useVenueOrdersTitle(path: string): string {
  const { t } = venueOrdersCopy.useCopy();
  const view = readVenueParams(new URL(path, location.origin).search).view;
  return view === 'open' ? t('viewOpen') : view === 'executions' ? t('viewExecutions') : t('historyTitle');
}
