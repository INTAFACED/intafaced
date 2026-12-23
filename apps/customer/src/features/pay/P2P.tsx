import { useMemo, type ReactNode } from 'react';
import { createPersonalPayApi } from './pay-api';
import { useP2PView, type P2PView } from './p2p-view';
import { P2PBoard } from './p2p-board/Board';
import { OrderRoom } from './p2p-order/OrderRoom';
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
  const tradeId = params.get('tradeId') ?? path.match(/^\/p2p\/orders\/([^/?]+)/)?.[1];
  const showOrders = current === '/uc/order' || current === '/p2p/orders';
  if (showOrders || Boolean(tradeId)) return payFrame(<OrderRoom pay={pay} tradeId={tradeId ?? null} userId={userId} />);
  return <P2PBoard key={path} pay={pay} userId={userId} />;
}
