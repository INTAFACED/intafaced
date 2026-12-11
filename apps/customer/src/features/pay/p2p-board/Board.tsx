// volt-room: /p2p
// The person-to-person board in the APP design system (packages/ui/src/app), as drawn for the beta: on a laptop the
// offers, how an order works and what you need on the left,
// your orders and their export on the right; on a phone one of the two at a time.
import { useState } from 'react';
import { Col, Grid, PageHead, Seg } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { payCopy } from '../copy';
import { P2PTabs } from '../p2p-tabs';
import type { PersonalPayApi } from '../pay-api';
import { P2POffers } from '../P2POffers';
import { ExportOrders, YourOrders } from '../personal/OrderHistory';
import { HowOrders } from '../p2p-app/HowOrders';
import { Verification } from '../p2p-app/Verification';

type Side = 'offers' | 'orders';

export function P2PBoard({ pay, userId, offerOpen }: { pay: PersonalPayApi; userId: string | null; offerOpen: boolean }) {
  const [shown, setShown] = useState<Side>('offers');
  const words = payCopy.t('externalPaymentLedgerEscrowAndARecorded');
  return (
    <AppScope>
      <Grid>
        <PageHead title={payCopy.t('personToPerson')} words={words} lede={words} />
        <Col span={12}>
          <P2PTabs look="app" current="/p2p" />
        </Col>
        <Col span={12} on="phone">
          <Seg
            inPage
            label={`${payCopy.t('offers')} · ${payCopy.t('yourOrders')}`}
            options={[
              { id: 'offers', label: payCopy.t('offers') },
              { id: 'orders', label: payCopy.t('yourOrders') },
            ]}
            chosen={shown}
            onChoose={setShown}
          />
        </Col>
        <Col span={8} stack="col" on={shown === 'offers' ? undefined : 'laptop'}>
          <P2POffers pay={pay} userId={userId} mine={false} />
          {offerOpen ? null : <Verification pay={pay} userId={userId} />}
          <HowOrders />
        </Col>
        <Col span={4} stack="col" on={shown === 'orders' ? undefined : 'laptop'}>
          <YourOrders pay={pay} userId={userId} compact />
          <ExportOrders pay={pay} />
        </Col>
      </Grid>
    </AppScope>
  );
}
