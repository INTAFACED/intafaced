/**
 * Execution room (/execution): work a large order over time (TWAP / VWAP / POV), show only a part of it (iceberg), spread
 * it over a price range (scaled), read every child order and fill, and see which routing capabilities exist and which are
 * blocked. Everything shown is read from the service; nothing is invented.
 */
import { useState } from 'react';
import type { ScreenProps } from '../../../../app/screen-types';
import { Tag } from '@intafaced/ui/lit';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { useSession } from '../rooms/ui';
import { Freshness } from '../rooms/RoomNotices';
import { RoomFrame } from '../rooms/RoomFrame';
import { AlgoTab } from './AlgoTab';
import { BlotterTab } from './BlotterTab';
import { IcebergTab } from './IcebergTab';
import { RoutingTab } from './RoutingTab';
import { ScaledTab } from './ScaledTab';
import { execCopy } from './copy';
import { useAlgoIds, useAlgoPolicy, useExecMarkets, useParents } from './data';
import { Gate, SignInState } from './parts';

const TAB_ID = 'execution';

export default function Screen(_props: ScreenProps) {
  const { t } = execCopy.useCopy();
  const { userId } = useSession();
  const policy = useAlgoPolicy();
  const markets = useExecMarkets();
  const { ids } = useAlgoIds(userId);
  const parents = useParents(ids);
  const [tab, setTab] = useState('algo');

  const meta = (
    <>
      <Freshness asOf={policy.status === 'ready' ? policy.asOf : null} refused={policy.status === 'refused'} />
      {policy.status === 'ready' ? (
        <Tag tone={policy.data.capability.jobsEnabled ? 'accent' : 'warn'}>
          {policy.data.capability.jobsEnabled ? t('Scheduler running') : t('Scheduler off chip')}
        </Tag>
      ) : null}
    </>
  );

  return (
    <RoomFrame title={t('Execution')} description={t('Execution description')} meta={meta}>
      {!userId ? (
        <SignInState />
      ) : (
        <div className="lt-stack">
          <Tabs
            id={TAB_ID}
            label={t('Execution tabs')}
            value={tab}
            onChange={setTab}
            items={[
              { value: 'algo', label: t('Algo orders') },
              { value: 'iceberg', label: t('Iceberg') },
              { value: 'scaled', label: t('Scaled') },
              { value: 'blotter', label: t('Child orders and fills') },
              { value: 'routing', label: t('Routing') },
            ]}
          />
          <TabPanel id={TAB_ID} value="algo" current={tab}>
            <Gate load={markets}>{(list) => <AlgoTab markets={list} policy={policy} userId={userId} />}</Gate>
          </TabPanel>
          <TabPanel id={TAB_ID} value="iceberg" current={tab}>
            <Gate load={markets}>{(list) => <IcebergTab markets={list} />}</Gate>
          </TabPanel>
          <TabPanel id={TAB_ID} value="scaled" current={tab}>
            <Gate load={markets}>{(list) => <ScaledTab markets={list} />}</Gate>
          </TabPanel>
          <TabPanel id={TAB_ID} value="blotter" current={tab}>
            <BlotterTab parents={parents.status === 'ready' ? parents.data : []} />
          </TabPanel>
          <TabPanel id={TAB_ID} value="routing" current={tab}>
            <RoutingTab />
          </TabPanel>
        </div>
      )}
    </RoomFrame>
  );
}
