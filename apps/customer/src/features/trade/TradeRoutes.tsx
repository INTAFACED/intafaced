import { uiDirection } from '../../shared/locale';
import { tradeCopy as copy, CopyText, choiceNode } from './copy';
import { Suspense, useMemo, type ReactNode } from 'react';
import { useApi, useSession } from '../session';
import { savePreferences, usePreferences } from '../../shared/preferences';
import { navigate } from '../../app/location';
import { screens } from '../../app/screens';
import { hiddenFeatureFor } from '../../app/feature-registry';
import { useResource } from '../../shared/resource';
import { useWhenSet } from '../../shared/outside';
import { createTradeApi } from './trade-api';
import { TradingTools } from './TradingTools';
import { BotsRoom } from './screen/copybots/BotsRoom';
import { CopyRoom } from './screen/copybots/CopyRoom';
import { CalendarRoom, NewsRoom } from './news/NewsRooms';
import { RiskControl } from './risk/RiskControl';
import { VaultsRoom } from './vaults/VaultsRoom';
import { StakingRoom } from './staking/StakingRoom';
import { OrderDetailRoom } from './orders/OrderDetailRoom';
import { OrderHistoryRoom } from './orders/OrderHistoryRoom';
import { LeadApplyRoom } from './lead-apply/LeadApplyRoom';
import { MarketAnalyticsRoom } from './market-analytics/MarketAnalyticsRoom';
import { FuturesOrderDetail } from './orders/FuturesOrderDetail';
import { VenueOrdersRefusal } from './orders/VenueOrders';
import { VENUE_ORDER_ID } from './orders/venue-orders-address';
import { useVenueMode } from './use-venue-mode';
import { VenueReconnecting } from './venue-loading';
import { ordersCopy } from './orders/orders-copy';
import { OrderPageFrame } from './orders/orders-parts';
import { Button, Switch } from '@intafaced/ui/lit';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { FuturesOrdersRoom } from './orders/FuturesOrdersRoom';
import OrdersRecords from './orders/OrdersRecords';
import { RecordsHidden } from './screen/records/RecordsFrame';
import { useAppProduct } from '@intafaced/ui/product';
import './trade.css';

const modes = ['Spot', 'Margin', 'Futures', 'Options', 'Copy', 'Bots', 'Execution', 'Quote desk'];
const modeRoutes: Record<string, string> = {
  Spot: '/exchange',
  Margin: '/trade/margin',
  Futures: '/trade/futures',
  Options: '/trade/options',
  Copy: '/trade/copy',
  Bots: '/trade/bots',
  Execution: '/execution',
  Convert: '/trade/convert',
  'Quote desk': '/otc',
};
let catalogueIdentity = 0;

function decodedSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function TradeRoutes({ path }: { path: string }) {
  const pathname = new URL(path, location.origin).pathname.replace(/\/+$/, '');
  if (pathname === '/trade/news') return <NewsRoom />;
  if (pathname === '/trade/calendar') return <CalendarRoom />;
  if (pathname === '/trade/risk') return <RiskControl />;
  if (pathname === '/trade/vaults') return <VaultsRoom />;
  if (pathname === '/trade/staking') return <StakingRoom />;
  if (pathname === '/copy/lead/apply') return <LeadApplyRoom />;
  const analytics = /^\/trade\/analytics\/([^/]+)$/.exec(pathname);
  if (analytics) return <MarketAnalyticsRoom pair={decodedSegment(analytics[1]!)} />;
  const match = /^\/trade\/orders(?:\/([^/]+))?$/.exec(pathname);
  if (match) return <OrderRoute path={path} orderId={match[1] ? decodedSegment(match[1]) : null} />;
  return <TradeModeRoutes path={path} />;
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

function TradeModeRoutes({ path }: { path: string }) {
  const route = new URL(path, location.origin),
    pathname = route.pathname;
  const preferences = usePreferences();
  const { languageFor } = copy.forLocale(preferences.language);
  const transport = useApi(),
    api = useMemo(() => createTradeApi(transport), [transport]),
    { userId } = useSession();
  const catalogueKey = useMemo(() => ++catalogueIdentity, [transport]);
  const catalogue = useResource((signal) => api.markets(signal), `trade-catalogue:${catalogueKey}`);
  const simulation = route.searchParams.get('simulated') === 'true';
  const activeMode = pathname.startsWith('/trade/convert')
    ? 'Convert'
    : pathname.startsWith('/otc')
      ? 'Quote desk'
      : pathname.startsWith('/execution')
        ? 'Execution'
        : (modes.find((mode) => mode !== 'Spot' && pathname.includes(`/trade/${mode.toLowerCase()}`)) ?? 'Spot');
  const markets = catalogue.resource.status === 'ready' ? catalogue.resource.data : [];
  const visible = markets.filter(
    (market) =>
      market.paper === simulation &&
      (activeMode === 'Futures' ? market.swap || market.future : activeMode === 'Options' ? market.option : market.spot),
  );
  useWhenSet(activeMode === 'Spot' ? activeMode : null, () => navigate('/trade', true));
  if (activeMode === 'Spot') return null;
  if (activeMode === 'Copy') return <CopyRoom path={path} />;
  if (activeMode === 'Bots') return <BotsRoom path={path} />;
  return (
    <div
      className="trade-root"
      lang={copy.forLocale(preferences.language).renderedLocale}
      dir={uiDirection(copy.forLocale(preferences.language).renderedLocale)}
    >
      <nav className="trade-modes" aria-label={copy.t('tradingModes')} lang={languageFor('tradingModes')}>
        <div className="trade-mode-links">
          {modes.map((mode) => (
            <a
              key={mode}
              aria-current={activeMode === mode ? 'page' : undefined}
              href={`${modeRoutes[mode]}${simulation ? '?simulated=true' : ''}`}
            >
              {choiceNode(mode)}
            </a>
          ))}
        </div>
        {hiddenFeatureFor(pathname, '?simulated=true') ? null : (
          <label className="trade-simulation">
            <Switch
              label={copy.t('simulated').trim()}
              lang={languageFor('simulated')}
              checked={simulation}
              onChange={(next) => {
                const target = new URL(location.href);
                if (next) target.searchParams.set('simulated', 'true');
                else target.searchParams.delete('simulated');
                navigate(`${target.pathname}${target.search}${target.hash}`, true);
              }}
            />
            <CopyText k="simulated" />
          </label>
        )}
      </nav>
      <TradingTools
        key={`${activeMode}:${simulation}:${userId ?? 'guest'}`}
        api={api}
        transport={transport}
        mode={activeMode}
        markets={visible}
        simulation={simulation}
      />
    </div>
  );
}
