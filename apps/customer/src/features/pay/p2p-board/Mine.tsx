// volt-room: /uc/ad
// Your offers, in the APP design system: the same board parts as /p2p, for the offers you posted.
import { Col, Grid, PageHead } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { payCopy } from '../copy';
import { P2PTabs } from '../p2p-tabs';
import type { PersonalPayApi } from '../pay-api';
import { P2POffers } from '../P2POffers';

export function P2PMine({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const words = payCopy.t('externalPaymentLedgerEscrowAndARecorded');
  return (
    <AppScope>
      <Grid>
        <PageHead title={payCopy.t('personToPerson')} words={words} lede={words} />
        <Col span={12}>
          <P2PTabs look="app" current="/uc/ad" />
        </Col>
        <Col span={12} stack="col">
          <P2POffers pay={pay} userId={userId} mine />
        </Col>
      </Grid>
    </AppScope>
  );
}
