import { Suspense, type ReactNode } from 'react';
import { useSession } from '../session';
import { savePreferences, usePreferences } from '../../shared/preferences';
import { screens } from '../../app/screens';
import { RiskControl } from './risk/RiskControl';
import { OrderDetailRoom } from './orders/OrderDetailRoom';
import { OrderHistoryRoom } from './orders/OrderHistoryRoom';
import { MarketAnalyticsRoom } from './market-analytics/MarketAnalyticsRoom';
import { FuturesOrderDetail } from './orders/FuturesOrderDetail';
import { VenueOrdersRefusal } from './orders/VenueOrders';
import { VENUE_ORDER_ID } from './orders/venue-orders-address';
import { useVenueMode } from './use-venue-mode';
import { VenueReconnecting } from './venue-loading';
import { ordersCopy } from './orders/orders-copy';
import { OrderPageFrame } from './orders/orders-parts';
import { Button } from '@intafaced/ui/lit';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { FuturesOrdersRoom } from './orders/FuturesOrdersRoom';
import OrdersRecords from './orders/OrdersRecords';
import { RecordsHidden } from './screen/records/RecordsFrame';
import { useAppProduct } from '@intafaced/ui/product';
import './trade.css';

function decodedSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function TradeRoutes({ path }: { path: string }) {
  const pathname = new URL(path, location.origin).pathname.replace(/\/+$/, '');
  if (pathname === '/trade/risk') return <RiskControl />;
  const analytics = /^\/trade\/analytics\/([^/]+)$/.exec(pathname);
  if (analytics) return <MarketAnalyticsRoom pair={decodedSegment(analytics[1]!)} />;
  const match = /^\/trade\/orders(?:\/([^/]+))?$/.exec(pathname);
  if (match) return <OrderRoute path={path} orderId={match[1] ? decodedSegment(match[1]) : null} />;
  return null;
}

function OrderRoute({ path, orderId }: { path: string; orderId: string | null }) {
  const { userId } = useSession();
  const { hideBalances } = usePreferences();
  const { t } = ordersCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  if (userId && hideBalances)
    return desktop ? (
      <RecordsHidden room="orders" />
    ) : (
      <OrderPageFrame title={t(orderId ? 'detailTitle' : 'historyTitle')}>
        <Button onClick={() => savePreferences({ hideBalances: false })}>{t('showBalances')}</Button>
        <a className="lt-link" href="/trade/futures">
          {t('tradingDesk')}
        </a>
      </OrderPageFrame>
    );
  const product = new URL(path, location.origin).searchParams.get('product');
  const futures = product === 'futures';
  if (orderId !== null) {
    if (!futures && VENUE_ORDER_ID.test(orderId)) return <OrdersOnDesk path={path} order={orderId} />;
    return futures ? <FuturesOrderDetail orderId={orderId} /> : <OrderDetailRoom orderId={orderId} />;
  }
  if (product === 'venue') return <OrdersOnDesk path={path} />;
  if (futures) return <FuturesOrdersRoom path={path} />;
  if (product === 'spot') return <OrderHistoryRoom path={path} />;
  return <OrdersOnDesk path={path} off={<OrderHistoryRoom path={path} />} />;
}
const PerpsDesk = screens['trade/futures'];

function OrdersOnDesk({ path, off, order = null }: { path: string; off?: ReactNode; order?: string | null }) {
  const desktop = useAppProduct() === 'desktop';
  return desktop ? (
    <OrdersRecords path={path} order={order} off={off ?? <VenueOrdersRefusal />} />
  ) : (
    <OrdersOnPhone path={path} off={off} />
  );
}

function OrdersOnPhone({ path, off }: { path: string; off?: ReactNode }) {
  const venue = useVenueMode();
  const { userId } = useSession();
  const url = new URL(path, location.origin);
  const waiting = (
    <div role="status" aria-busy="true">
      <Skeleton shape="chart" />
    </div>
  );
  if (venue.mode === 'checking')
    return (
      <>
        {waiting}
        <VenueReconnecting mode={venue} />
      </>
    );
  if (venue.mode === 'on' && userId)
    return (
      <Suspense fallback={waiting}>
        <PerpsDesk path={url.pathname} search={url.search} params={{}} />
      </Suspense>
    );
  return off && venue.mode !== 'on' ? off : <VenueOrdersRefusal />;
}
