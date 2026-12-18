import { Col, Grid, PageHead } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { payCopy } from '../copy';
import { P2PAppTabs } from '../p2p-app/P2PAppTabs';
import type { PersonalPayApi } from '../pay-api';
import { OrderHistory } from '../personal/OrderHistory';
import { OrderDetailRoom } from './OrderDetailRoom';

export { destinationRows, OrderActions, OrderDetail, OrderPaymentDetails } from './OrderDetailRoom';

export function OrderRoom({ pay, tradeId, userId }: { pay: PersonalPayApi; tradeId: string | null; userId: string | null }) {
  if (tradeId) return <OrderDetailRoom pay={pay} tradeId={tradeId} userId={userId} />;
  const words = payCopy.t('externalPaymentLedgerEscrowAndARecorded');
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
