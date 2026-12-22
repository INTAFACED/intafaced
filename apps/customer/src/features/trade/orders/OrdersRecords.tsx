import type { ReactNode } from 'react';
import { WalletBar } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { VenueOrdersPanel } from './VenueOrders';
import { useVenueOrdersTitle } from './venue-orders-address';

export default function OrdersRecords({ path, order, off }: { path: string; order: string | null; off: ReactNode }) {
  const title = useVenueOrdersTitle(path);
  return (
    <VenueRecords room="orders" off={off}>
      {({ owner, status }) => (
        <RecordsFrame
          room="orders"
          title={title}
          side={
            <div className="rec-wallet">
              <WalletBar />
            </div>
          }
        >
          <div className="rec-fill">
            <VenueOrdersPanel path={path} owner={owner} status={status} order={order} />
          </div>
        </RecordsFrame>
      )}
    </VenueRecords>
  );
}
