import { Col, Grid, PageHead, Workspace, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/activity.css';
import { AppScope } from '../../../shared/app-system';
import { payCopy } from '../copy';
import { P2PAppTabs } from '../p2p-app/P2PAppTabs';
import type { PersonalPayApi } from '../pay-api';
import { ExportOrders, OrderHistory, YourOrders } from '../personal/OrderHistory';
import { MerchantTodos } from '../personal/p2p-console';
import { OrderDetailRoom } from './OrderDetailRoom';

export { destinationRows, OrderActions, OrderDetail, OrderPaymentDetails } from './OrderDetailRoom';

export function OrderRoom({ pay, tradeId, userId }: { pay: PersonalPayApi; tradeId: string | null; userId: string | null }) {
  const desk = useAppProduct() === 'desktop';
  if (tradeId) return <OrderDetailRoom pay={pay} tradeId={tradeId} userId={userId} />;
  const words = payCopy.t('externalPaymentLedgerEscrowAndARecorded');
  if (desk)
    return (
      <AppScope>
        <Workspace
          label={payCopy.t('personToPerson')}
          sideLabel={payCopy.t('yourOrders')}
          side={
            <>
              <MerchantTodos pay={pay} userId={userId} />
              <ExportOrders pay={pay} />
            </>
          }
        >
          <section className="ws-pane p2p-top" aria-labelledby="p2p-title">
            <header className="ws-head">
              <h1 className="app-title" id="p2p-title">
                {payCopy.t('personToPerson')}
              </h1>
              <span className="ws-sub">{words}</span>
            </header>
            <div className="ws-body">
              <P2PAppTabs current="/uc/order" />
            </div>
          </section>
          <YourOrders pay={pay} userId={userId} />
        </Workspace>
      </AppScope>
    );
  return (
    <AppScope>
      <Grid>
        <PageHead title={payCopy.t('personToPerson')} words={words} lede={words} />
        <Col span={12}>
          <P2PAppTabs current="/uc/order" />
        </Col>
        <Col span={12} stack="col">
          <OrderHistory pay={pay} userId={userId} />
        </Col>
      </Grid>
    </AppScope>
  );
}
