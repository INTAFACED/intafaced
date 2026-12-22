import { useState } from 'react';
import { Col, EmptyPreview, Grid, Note, OnlyOn, PageHead, Pane, Panel, Seg, Skel, Workspace, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/agents.css';
import { AppScope } from '../../../shared/app-system';
import { useResource } from '../../../shared/resource';
import { payCopy } from '../copy';
import type { PersonalPayApi } from '../pay-api';
import { BOARD_PAGE } from '../P2POffers';
import { ExportOrders } from '../personal/OrderHistory';
import { HowOrders } from '../p2p-app/HowOrders';
import { useVerification } from '../p2p-app/Verification';
import { boardCopy } from './board-copy';
import { MyOrders } from './MyOrders';
import { BoardOffers, readArrival } from './Offers';

type Side = 'offers' | 'orders';

export function P2PBoard({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const { t } = boardCopy.useCopy();
  const [shown, setShown] = useState<Side>('offers');
  const desktop = useAppProduct() === 'desktop';
  const [arrival, setArrival] = useState(readArrival);
  const [visit, setVisit] = useState(0);
  const { query, makerId, offerId } = arrival;
  const asked = { ...query, ...(makerId ? { makerId } : {}) };
  const first = useResource(
    (signal) => pay.offerPage({ ...asked, limit: BOARD_PAGE }, signal),
    `pay:offer-landing:${userId}:${JSON.stringify(asked)}`,
  );
  const empty =
    first.resource.status === 'ready' && first.resource.data.offers.length === 0 && Object.keys(asked).length === 0 && offerId === null;
  const how = (
    <OnlyOn on="desktop">
      <div>
        <HowOrders pay={pay} />
      </div>
    </OnlyOn>
  );
  const verification = useVerification({
    pay,
    userId,
    openOffer: (next) => {
      setArrival({ ...arrival, offerId: next });
      setVisit(visit + 1);
    },
  });
  if (desktop)
    return (
      <AppScope>
        <div className="ag-room">
          <Workspace
            label={payCopy.t('personToPerson')}
            sideLabel={payCopy.t('yourOrders')}
            side={
              <>
                <MyOrders pay={pay} userId={userId} />
                {verification.row}
                {empty ? null : <ExportOrders pay={pay} compact />}
              </>
            }
          >
            <Pane level={1} title={payCopy.t('personToPerson')} sub={<span>{t('words')}</span>} />
            {empty ? (
              <>
                <Pane label={payCopy.t('offers')}>
                  <Note center disc="swap" name={t('noneTitle')} sub={t('noneBody')} />
                </Pane>
                <Pane title={payCopy.t('offers')}>
                  <EmptyPreview preview={<Skel rows={3} label={payCopy.t('offers')} />} words={t('nonePreview')} />
                </Pane>
              </>
            ) : (
              <Pane flush label={payCopy.t('offers')}>
                <div className="pp-board">
                  <BoardOffers key={visit} pay={pay} userId={userId} arrival={arrival} first={first.resource} retry={first.reload} />
                </div>
              </Pane>
            )}
            <Pane flush>
              <div className="pp-how">{how}</div>
            </Pane>
          </Workspace>
        </div>
        {verification.sheet}
      </AppScope>
    );
  return (
    <AppScope>
      <Grid>
        <PageHead title={payCopy.t('personToPerson')} phoneTitle={t('phoneTitle')} words={t('words')} lede={t('words')} />
        {empty ? (
          <>
            <Col span={8} stack="col">
              <Panel label={payCopy.t('offers')}>
                <Note center disc="swap" name={t('noneTitle')} sub={t('noneBody')} />
              </Panel>
              <Panel title={payCopy.t('offers')}>
                <EmptyPreview preview={<Skel rows={3} label={payCopy.t('offers')} />} words={t('nonePreview')} />
              </Panel>
              {how}
            </Col>
            <Col span={4} stack="col">
              <MyOrders pay={pay} userId={userId} />
              {verification.row}
            </Col>
          </>
        ) : (
          <>
            <Col span={12} on="phone">
              <div data-testid="p2p-phone-tabs">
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
              </div>
            </Col>
            <Col span={8} stack="col" tabOff={shown !== 'offers'}>
              <BoardOffers key={visit} pay={pay} userId={userId} arrival={arrival} first={first.resource} retry={first.reload} />
              {how}
              {verification.row}
            </Col>
            <Col span={4} stack="col" tabOff={shown !== 'orders'}>
              <MyOrders pay={pay} userId={userId} />
              <ExportOrders pay={pay} compact />
            </Col>
          </>
        )}
      </Grid>
      {verification.sheet}
    </AppScope>
  );
}
