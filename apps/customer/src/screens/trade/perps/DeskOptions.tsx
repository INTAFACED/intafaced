import { useMemo, useState } from 'react';
import { Segmented } from '@intafaced/ui/lit';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { ChainTab } from '../options/ChainTab';
import { useCheckStatus } from '../options/check';
import { optionsCopy } from '../options/copy';
import { useOptionMarkets, useOptionOrders, useOptionsPolicy } from '../options/data';
import { analyse } from '../options/model';
import { OrdersTab } from '../options/OrdersTab';
import { PayoffResult } from '../options/PayoffResult';
import { BLANK_ENTRY, Ticket } from '../options/Ticket';
import type { ListedMarket, OptionsPolicy } from '../rooms/api';
import { WriteNotice } from '../rooms/RoomNotices';
import type { Loadable } from '../rooms/ui';
import { useRoomWriter } from '../rooms/write';
import { perpsCopy } from './copy';
import { keptSettings, useDeskSettingsRecord } from './desk-settings';

/**
 * The desk's Options layout: the options room's own chain, orders, ticket and payoff (screens/trade/options) as panels.
 * What the panels share is held by the frame: the contract picked, what is typed for it, and which ticket the order
 * panel shows.
 */
export function useDeskOptions() {
  const [contract, setContract] = useState<string | null>(null);
  const entry = useState(BLANK_ENTRY);
  const [ticket, setTicket] = useState<'option' | 'perpetual'>('option');
  return { contract, setContract, entry, ticket, setTicket };
}
export type DeskOptions = ReturnType<typeof useDeskOptions>;

function useContract(symbol: string | null): { market: ListedMarket | null; list: ListedMarket[] | null } {
  const markets = useOptionMarkets();
  const list = markets.status === 'ready' ? markets.data : null;
  return { market: list?.find((m) => m.symbol === symbol) ?? null, list };
}

/** The desk trades paper contracts only: whatever the policy says of live orders, a live contract's ticket stays disabled. */
function paperOnly(policy: Loadable<OptionsPolicy>): Loadable<OptionsPolicy> {
  if (policy.status !== 'ready') return policy;
  return { ...policy, data: { ...policy.data, allowed: { ...policy.data.allowed, liveOptionsOrders: false } } };
}

/** The chain, and the person's option orders. `onBase` hears the asset under a contract as it is picked. */
export function OptionChain({ options, onBase }: { options: DeskOptions; onBase: (base: string) => void }) {
  const { t } = optionsCopy.useCopy();
  const policy = useOptionsPolicy();
  const markets = useOptionMarkets();
  const writer = useRoomWriter();
  const [tab, setTab] = useState('chain');
  const bySymbol = useMemo(() => new Map((markets.status === 'ready' ? markets.data : []).map((m) => [m.symbol, m])), [markets]);
  const symbols = useMemo(() => new Set(bySymbol.keys()), [bySymbol]);
  const orders = useOptionOrders(symbols, tab === 'orders');
  const pick = (symbol: string) => {
    options.setContract(symbol);
    options.setTicket('option');
    const base = bySymbol.get(symbol)?.base;
    if (base) onBase(base);
  };
  return (
    <>
      <Tabs
        id="desk-options"
        label={t('Options')}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'chain', label: t('Tab chain') },
          { value: 'orders', label: t('Tab orders') },
        ]}
      />
      <TabPanel id="desk-options" value="chain" current={tab}>
        <div data-lit-empty="inline">
          <ChainTab markets={markets} policy={policy} selected={options.contract} onSelect={pick} />
        </div>
      </TabPanel>
      <TabPanel id="desk-options" value="orders" current={tab}>
        <OrdersTab open={orders.open} closed={orders.closed} markets={bySymbol} writer={writer} />
      </TabPanel>
    </>
  );
}

/** The result at expiry of the contract picked, from the side, size and price in its ticket. */
export function OptionPayoff({ options }: { options: DeskOptions }) {
  const { t } = perpsCopy.useCopy();
  const { market } = useContract(options.contract);
  if (!market) return <p className="lt-hint">{t('Payoff needs a contract')}</p>;
  if (!market.optionType || !market.strike || !market.contractSize) return <p className="lt-hint">{t('Payoff needs terms')}</p>;
  const [{ side, size, price }] = options.entry;
  const analysis = analyse([{ side, right: market.optionType, strike: market.strike, qty: size, premium: price }], market.contractSize);
  return analysis ? <PayoffResult analysis={analysis} paper={market.paper} /> : <p className="lt-hint">{t('Payoff needs numbers')}</p>;
}

/** The order panel's switch between the option ticket and the perpetual one, and the option ticket while it is shown. */
export function OptionTicket({ options }: { options: DeskOptions }) {
  const { t } = perpsCopy.useCopy();
  return (
    <>
      <Segmented
        label={t('Ticket shown')}
        value={options.ticket}
        onChange={options.setTicket}
        options={[
          { value: 'option', label: t('Option ticket') },
          { value: 'perpetual', label: t('Perpetual ticket') },
        ]}
      />
      {options.ticket === 'option' ? <ContractTicket options={options} /> : null}
    </>
  );
}

function ContractTicket({ options }: { options: DeskOptions }) {
  const { t } = optionsCopy.useCopy();
  const policy = useOptionsPolicy();
  const { market, list } = useContract(options.contract);
  const writer = useRoomWriter();
  const { record } = useDeskSettingsRecord();
  const { check, note } = useCheckStatus(writer, options.contract);
  return (
    <div className="pd-option-ticket">
      <WriteNotice writer={writer} onCheck={(id) => void check(id)} done={t('Request done')} />
      {note ? (
        <p role="status" className="lt-hint">
          {note}
        </p>
      ) : null}
      <Ticket
        market={market}
        hasContracts={list === null || list.length > 0}
        policy={paperOnly(policy)}
        writer={writer}
        entry={options.entry}
        startTif={keptSettings(record).orders?.option?.timeInForce}
      />
    </div>
  );
}
