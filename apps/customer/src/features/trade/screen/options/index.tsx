import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../../../app/screen-types';
import { Tag } from '@intafaced/ui/lit';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { RoomFrame } from '../rooms/RoomFrame';
import { Freshness, WriteNotice } from '../rooms/RoomNotices';
import { asOfOf } from '../rooms/read';
import { useRoomWriter } from '../rooms/write';
import { ChainTab } from './ChainTab';
import { OrdersTab } from './OrdersTab';
import { PositionsTab } from './PositionsTab';
import { RulesTab } from './RulesTab';
import { SettlementTab } from './SettlementTab';
import { StrategyTab } from './StrategyTab';
import { keptSettings, useDeskSettings } from '../perps/desk-settings';
import { Ticket } from './Ticket';
import { useCheckStatus } from './check';
import { optionsCopy } from './copy';
import { useOptionMarkets, useOptionOrders, useOptionsPolicy } from './data';

type TabId = 'chain' | 'strategy' | 'orders' | 'positions' | 'settlement' | 'rules';
const TABS: readonly TabId[] = ['chain', 'strategy', 'orders', 'positions', 'settlement', 'rules'];
const TAB_ID = 'options';

export default function Screen(_props: ScreenProps) {
  const { t } = optionsCopy.useCopy();
  const policy = useOptionsPolicy();
  const markets = useOptionMarkets();
  const writer = useRoomWriter();
  const { record } = useDeskSettings();
  const [tab, setTab] = useState<TabId>('chain');
  const [symbol, setSymbol] = useState<string | null>(null);
  const [greeksLinked, setGreeksLinked] = useState<boolean | null>(null);

  const list = markets.status === 'ready' ? markets.data : null;
  const bySymbol = useMemo(() => new Map((list ?? []).map((m) => [m.symbol, m])), [list]);
  const symbols = useMemo(() => new Set(bySymbol.keys()), [bySymbol]);
  const selected = symbol ? (bySymbol.get(symbol) ?? null) : null;
  const orders = useOptionOrders(symbols, tab === 'orders');
  const { check, note } = useCheckStatus(writer, selected?.symbol ?? null);

  const allowed = policy.status === 'ready' ? policy.data.allowed : null;
  const chips = (
    <>
      <Freshness asOf={asOfOf(markets)} refused={markets.status === 'refused'} />
      <Tag tone="neutral">
        {allowed ? (allowed.liveOptionsOrders ? t('Live orders allowed') : t('Live orders blocked')) : t('Live orders unknown')}
      </Tag>
      <Tag tone="neutral">
        {!allowed || !allowed.paperOptionsOrders
          ? t('Paper orders blocked')
          : list && list.some((m) => m.paper)
            ? t('Paper orders allowed')
            : t('No paper contract listed')}
      </Tag>
      {greeksLinked !== null ? <Tag tone="neutral">{greeksLinked ? t('Greeks available') : t('Greeks not linked here')}</Tag> : null}
    </>
  );

  return (
    <RoomFrame title={t('Options')} description={t('Options description')} meta={chips}>
      <div className="lt-stack">
        <WriteNotice writer={writer} onCheck={(id) => void check(id)} done={t('Request done')} />
        {note ? (
          <p role="status" className="lt-hint">
            {note}
          </p>
        ) : null}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="lt-stack min-w-0">
            <Tabs
              id={TAB_ID}
              label={t('Options')}
              value={tab}
              onChange={(v) => setTab(v as TabId)}
              items={TABS.map((id) => ({ value: id, label: t(`Tab ${id}`) }))}
            />
            <TabPanel id={TAB_ID} value="chain" current={tab}>
              <ChainTab markets={markets} policy={policy} selected={symbol} onSelect={setSymbol} />
            </TabPanel>
            <TabPanel id={TAB_ID} value="strategy" current={tab}>
              <StrategyTab selected={selected} onGreeksLinked={setGreeksLinked} />
            </TabPanel>
            <TabPanel id={TAB_ID} value="orders" current={tab}>
              <OrdersTab open={orders.open} closed={orders.closed} markets={bySymbol} writer={writer} />
            </TabPanel>
            <TabPanel id={TAB_ID} value="positions" current={tab}>
              <PositionsTab />
            </TabPanel>
            <TabPanel id={TAB_ID} value="settlement" current={tab}>
              <SettlementTab policy={policy} />
            </TabPanel>
            <TabPanel id={TAB_ID} value="rules" current={tab}>
              <RulesTab />
            </TabPanel>
          </div>
          <Ticket
            market={selected}
            hasContracts={list === null || list.length > 0}
            policy={policy}
            writer={writer}
            startTif={keptSettings(record).orders?.option?.timeInForce}
          />
        </div>
      </div>
    </RoomFrame>
  );
}
