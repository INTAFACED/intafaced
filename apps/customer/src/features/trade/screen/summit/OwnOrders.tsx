import type { ReactNode } from 'react';
import { displayAmount } from '../../../../shared/money';
import { useDeskStatus } from '../../venue/VenueSession';
import type { VenueOrder } from '../../venue-api';
import { WorkResting, type RestingWork } from '../futures/resting-work';
import { depthCopy } from './depth-copy';

export function OwnOrders({
  symbol,
  owner,
  orders,
  verbs,
}: {
  symbol: string;
  owner: string;
  orders: readonly VenueOrder[];
  verbs: Record<'buy' | 'sell', string>;
}): ReactNode {
  const { t } = depthCopy.useCopy();
  const status = useDeskStatus();
  const list = (work?: RestingWork) => (
    <>
      <h3>{t('Own orders', { symbol })}</h3>
      <ul data-worked={work ? '' : undefined}>
        {orders.map((order) => (
          <li key={order.venueClientOrderId} data-side={order.side === 'buy' ? 'bid' : 'ask'}>
            <span>
              {verbs[order.side]} {displayAmount(order.remaining)}
            </span>
            <span>{t(order.trigger ? 'Own stop' : 'Own order')}</span>
            <span>{displayAmount(order.trigger?.price ?? order.price)}</span>
            {work?.keysOf(order)}
          </li>
        ))}
      </ul>
      {work?.foot}
    </>
  );
  return status ? (
    <WorkResting owner={owner} status={status}>
      {list}
    </WorkResting>
  ) : (
    list()
  );
}
