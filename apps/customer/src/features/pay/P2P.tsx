import { useMemo, type ReactNode } from 'react';
import { P2PTabs } from './p2p-tabs';
import { payCopy } from './copy';
import { EmptyState, Page } from './ui-kit';
import { createPersonalPayApi } from './pay-api';
import { useP2PView, type P2PView } from './p2p-view';
import { CounterpartyRoom } from './p2p-counterparty/CounterpartyRoom';
import { p2pDepth } from './personal/p2p-depth-copy';
import { MethodsRoom } from './personal/MethodsRoom';
import { P2PBoard } from './p2p-board/Board';
import { P2PMine } from './p2p-board/Mine';
import { AccessRoom } from './p2p-access/AccessRoom';
import { OfferRoom } from './p2p-offer/OfferRoom';
import { OrderDetail, OrderRoom } from './p2p-order/OrderRoom';
import './pay-rooms.css';

export { destinationRows, OrderActions, OrderPaymentDetails } from './p2p-order/OrderRoom';

export function P2P({ path }: { path: string }) {
  const view = useP2PView();
  return <P2PCurrent key={view.epoch} path={path} view={view} />;
}
const payFrame = (room: ReactNode) => <div className="pay-p2p">{room}</div>;

function P2PCurrent({ path, view }: { path: string; view: P2PView }) {
  const { api, userId } = view;
  const pay = useMemo(() => createPersonalPayApi(api, userId, undefined, view.current), [view]);
  const params = new URLSearchParams(
    path.includes('?') ? path.slice(path.indexOf('?')) : typeof location === 'undefined' ? '' : location.search,
  );
  const current = path.split('?')[0] ?? '/p2p';
  const tradeId =
    current === '/checkuser'
      ? undefined
      : (params.get('tradeId') ?? (current === '/chat' ? params.get('id') : null) ?? path.match(/^\/p2p\/orders\/([^/?]+)/)?.[1]);
  const showOrders = current === '/uc/order' || current === '/p2p/orders';
  const showMine = current === '/uc/ad' || current === '/p2p/offers';
  const showMethods = current === '/p2p/methods' || params.get('view') === 'methods';
  const showAccess = current === '/p2p/access' || params.get('view') === 'access';
  const publish = current === '/uc/ad/create' || current === '/uc/ad/update' || current === '/p2p/offers/new';
  const counterparty = params.get('userId') ?? params.get('userid') ?? (current === '/checkuser' ? params.get('id') : null);
  if (current === '/checkuser')
    return payFrame(<CounterpartyRoom pay={pay} counterparty={counterparty} returnTo={params.get('returnTo')} />);
  if (showMethods && !tradeId && current !== '/chat' && !showOrders && !publish && !showAccess)
    return payFrame(<MethodsRoom pay={pay} userId={userId} />);
  if (showAccess && !tradeId && current !== '/chat' && !showOrders && !publish) return payFrame(<AccessRoom pay={pay} userId={userId} />);
  if ((showOrders || Boolean(tradeId)) && current !== '/chat')
    return payFrame(<OrderRoom pay={pay} tradeId={tradeId ?? null} userId={userId} />);
  if (publish && !tradeId)
    return payFrame(
      <OfferRoom pay={pay} userId={userId} mode={current === '/uc/ad/update' ? 'edit' : 'create'} offerId={params.get('offerId')} />,
    );
  if (showMine && !tradeId) return payFrame(<P2PMine pay={pay} userId={userId} />);
  if (current !== '/chat') return <P2PBoard key={path} pay={pay} userId={userId} />;
  return payFrame(
    <Page eyebrow={payCopy.t('personalPay')} title={payCopy.t('p2pOrder')}>
      <P2PTabs order current="/uc/order" />
      {tradeId ? (
        <OrderDetail pay={pay} tradeId={tradeId} userId={userId} />
      ) : (
        <EmptyState
          title={p2pDepth.t('chatPickTitle')}
          action={
            <a className="lt-button lt-button-primary" href="/uc/order">
              {p2pDepth.t('chatPickAction')}
            </a>
          }
        >
          {p2pDepth.t('chatPickBody')}
        </EmptyState>
      )}
    </Page>,
  );
}
