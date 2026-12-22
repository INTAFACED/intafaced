import { useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { ActionLimitWarning } from '../../account/AccountMode';
import type { VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import {
  FillsTable,
  OrdersTable,
  OutcomeLine,
  VenueHeader,
  type ActionResult,
  type RunAction,
  type VenueAccount,
} from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { venueOrdersCopy } from '../../orders/venue-orders-copy';
import { FrameHost, type ChartLayers, type DeskFrame, type DeskKeys, type DeskParts, type SpotChart } from '../futures/VenueFuturesDesk';
import { RecentOrders } from '../futures/VenueBlotter';
import { limitTimeInForce, useDeskView } from '../futures/desk-view';
import { CancelAsked, type CancelAsk } from './CancelAsked';
import { VenueCancelMany, VenueEditOrder } from './VenueOrderChanges';
import { VenueDeadMan } from './VenueDeadMan';
import { SpotStrip } from './SpotStrip';
import { useSpotMarketsAsShown } from './spot-shown-markets';
import { openDeskOn } from './ticket-handoff';
import { VenueDeskTicker } from './VenueDeskTicker';
import { VenueStatement } from './VenueStatement';
import { SpotPendingOrders } from './VenueConditionalOrders';
import { spotVenueCopy } from './venue-copy';
import type { VenueOrderType, VenueSide } from './venue-desk';
import type { TicketHandle } from './VenueSideForm';
import type { ChartOrderHost } from '../../../charts';
import type { TicketFill } from '../futures/VenueTicket';

type SpotTab = 'open' | 'history' | 'positions';

interface SpotOrders {
  status: VenueUp;
  market: VenueMarket;
  markets: readonly VenueMarket[];
  owner: string | null;
  account: VenueAccount;
  run: RunAction;
  cancel: (order: VenueOrder) => void;
  finished: VenueOrder[];
  tagOf: (clientOrderId: string) => string | undefined;
}

const perpetualIn = (markets: readonly VenueMarket[]) => (symbol: string) =>
  markets.some((m) => m.symbol === symbol && m.kind === 'perpetual');

export function SpotTables({
  orders: { status, market, markets, owner, account, run, cancel, finished, tagOf },
  tab,
  setTab,
  lastResult,
  editing,
  setEditing,
  selected,
  setSelected,
}: {
  orders: SpotOrders;
  tab: SpotTab;
  setTab: (tab: SpotTab) => void;
  lastResult: ActionResult | null;
  editing: VenueOrder | null;
  setEditing: (order: VenueOrder | null) => void;
  selected: ReadonlySet<string>;
  setSelected: (update: (now: ReadonlySet<string>) => ReadonlySet<string>) => void;
}) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const words = venueOrdersCopy.useCopy().t;
  const desktop = useAppProduct() === 'desktop';
  return (
    <div className="lt-panel" data-testid="venue-bottom">
      <Tabs
        id="venue-bottom"
        label={v('Open orders')}
        items={[
          { value: 'open', label: v('Open orders') },
          { value: 'history', label: v('Trade history') },
          { value: 'positions', label: v('Positions') },
        ]}
        value={tab}
        onChange={(x) => setTab(x as SpotTab)}
      />
      <OutcomeLine result={lastResult} owner={owner} />
      <div className="xd-bottom-tools">
        <a className="lt-link" data-testid="venue-history-link" href="/trade/orders?product=venue">
          {words('historyTitle')}
        </a>
        <VenueStatement status={status} owner={owner} />
      </div>
      <TabPanel id="venue-bottom" value="open" current={tab}>
        <OrdersTable
          orders={account.openOrders.data}
          read={{ failure: account.openOrders.failure, venueName: status.venue.displayName }}
          onCancel={cancel}
          isPerpetual={perpetualIn(markets)}
          tagOf={tagOf}
          onEdit={owner ? setEditing : undefined}
          select={{
            selected,
            header: t('Select'),
            label: (id) => t('Select order', { id }),
            onToggle: (id) =>
              setSelected((now) => {
                const next = new Set(now);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              }),
          }}
        />
        {desktop && owner ? <SpotPendingOrders owner={owner} market={market} /> : null}
        <VenueDeadMan status={status} owner={owner} run={run} />
        <VenueCancelMany
          orders={account.openOrders.data?.value ?? []}
          market={market}
          markets={markets}
          status={status}
          owner={owner}
          run={run}
          selected={(account.openOrders.data?.value ?? []).filter((o) => o.venueClientOrderId && selected.has(o.venueClientOrderId))}
          onDone={() => {
            setSelected(() => new Set());
            account.reload();
          }}
        />
        {editing && owner ? (
          <VenueEditOrder
            key={editing.venueClientOrderId ?? ''}
            order={editing}
            market={markets.find((m) => m.symbol === editing.symbol) ?? null}
            status={status}
            owner={owner}
            run={run}
            onDone={account.reload}
            onClose={() => setEditing(null)}
          />
        ) : null}
      </TabPanel>
      <TabPanel id="venue-bottom" value="history" current={tab}>
        <FillsTable fills={account.fills.data} symbol={market.symbol} tagOf={tagOf} />
        <OrdersTable orders={null} onCancel={cancel} finished={finished} tagOf={tagOf} />
      </TabPanel>
      <TabPanel id="venue-bottom" value="positions" current={tab}>
        <p data-testid="venue-positions-na">{t('Positions not applicable')}</p>
      </TabPanel>
    </div>
  );
}

interface SpotTicketKeys {
  openTicket: RefObject<(() => void) | null>;
  side: VenueSide;
  on: (side: VenueSide, type?: VenueOrderType) => TicketHandle | null;
  offeredTypes: readonly VenueOrderType[];
  bestBid: string | null;
  bestAsk: string | null;
  worstOf: (side: VenueSide) => string | null;
  fill: (side: VenueSide, fill: TicketFill) => boolean;
  focus: () => void;
  sayMissing: () => void;
}

function spotKeys(
  { openTicket, on, offeredTypes, bestBid, bestAsk, worstOf, fill: fillTicket, focus, sayMissing }: SpotTicketKeys,
  cancelOrders: ((only?: string) => void) | null,
): {
  keys: DeskKeys;
  toTicket: (side: VenueSide, fill?: TicketFill) => boolean;
} {
  const needTicket = () => flushSync(() => openTicket.current?.());
  const toTicket = (side: VenueSide, fill?: TicketFill) => {
    needTicket();
    return fill ? fillTicket(side, fill) : on(side) !== null;
  };
  const keys: DeskKeys = {
    trade: (side, kind) => {
      needTicket();
      const ticket = offeredTypes.includes(kind) ? on(side, kind) : (on(side), null);
      const at = kind === 'limit' ? (side === 'buy' ? bestAsk : bestBid) : '';
      if (at === null) return;
      ticket?.key(kind, at, kind === 'market' ? worstOf(side) : null);
    },
    focusSize: () => {
      needTicket();
      focus();
    },
    holdFlatten: () => undefined,
    letGoFlatten: () => undefined,
    closePosition: () => undefined,
    cancelOrders:
      cancelOrders ??
      (() => {
        needTicket();
        sayMissing();
      }),
  };
  return { keys, toTicket };
}

export function SpotDeskFrame({
  frame,
  orders,
  shown: shownMarket,
  keys: ticketKeys,
  feeLine,
  timeZone,
  pending,
  account,
  chart,
  stripTools,
  chartOrders,
  ticket,
  tables,
  rules,
  dialogs,
}: {
  frame: DeskFrame;
  orders: SpotOrders;
  shown: VenueMarket;
  keys: SpotTicketKeys;
  feeLine: ReactNode;
  timeZone: ComponentProps<typeof VenueDeskTicker>['timeZone'];
  pending: ReactNode;
  account: ReactNode;
  chart: SpotChart;
  stripTools: ReactNode;
  chartOrders: (host: ChartOrderHost | null, on: VenueMarket) => ReactNode;
  ticket: ReactNode;
  tables: ReactNode;
  rules: ReactNode;
  dialogs: ReactNode;
}) {
  const { t } = spotVenueCopy.useCopy();
  const { status, market, markets, owner } = orders;
  const [cancelling, setCancelling] = useState<CancelAsk | null>(null);
  const { keys, toTicket } = spotKeys(ticketKeys, owner ? (only = market.symbol) => setCancelling({ kind: 'cancel', symbol: only }) : null);
  const spotMarkets = useSpotMarketsAsShown(markets, shownMarket);
  const ticker = <VenueDeskTicker market={market} timeZone={timeZone} />;
  const elsewhere = (shown: VenueMarket): ChartLayers['toTicket'] => {
    return (side, fill) => openDeskOn(shown, 'spot', { side, fill });
  };
  const layers: ChartLayers = {
    orders: (host) => chartOrders(host, market),
    lines: [],
    orderLines: [],
    owner,
    position: null,
    positionUnread: false,
    openOrders: orders.account.openOrders.data?.value.length ?? 0,
    ticketSide: ticketKeys.side,
    toTicket,
    limitTif: limitTimeInForce(useDeskView().orders, market.timeInForce),
  };
  const parts: DeskParts = {
    kind: 'spot',
    status,
    market,
    perps: spotMarkets,
    choose: (symbol) => openDeskOn({ kind: 'spot', symbol }, 'spot'),
    header: <VenueHeader status={status} title={t('Spot on venue', { symbol: market.symbol })} feeLine={feeLine} />,
    ticker,
    strip: ({ layer, choose }) => (
      <SpotStrip market={market} markets={spotMarkets} choose={choose} layer={layer} facts={ticker} tools={stripTools} />
    ),
    alerts: (
      <>
        <ActionLimitWarning venueName={status.venue.displayName} />
        {pending}
      </>
    ),
    listing: [...markets],
    owner,
    totals: null,
    account: (figures) => (
      <div className="lt-stack">
        {account}
        {figures}
      </div>
    ),
    spotChart: chart,
    layersFor: (shown) =>
      shown.symbol === market.symbol ? layers : { ...layers, orders: (host) => chartOrders(host, shown), toTicket: elsewhere(shown) },
    toTicketOn: (shown) => (shown.symbol === market.symbol ? toTicket : elsewhere(shown)),
    ticket,
    nextStep: null,
    openTicket: ticketKeys.openTicket,
    keys,
    blotter: tables,
    orders: owner ? (
      <OrdersTable
        orders={orders.account.openOrders.data}
        read={{ failure: orders.account.openOrders.failure, venueName: status.venue.displayName }}
        onCancel={orders.cancel}
        isPerpetual={perpetualIn(markets)}
        tagOf={orders.tagOf}
      />
    ) : null,
    recentOrders: owner ? (
      <RecentOrders
        owner={owner}
        fills={orders.account.fills.data?.value ?? null}
        panel={{ venueName: status.venue.displayName, asset: market.baseAsset, onTrade: () => toTicket(ticketKeys.side) }}
      />
    ) : null,
    specs: rules,
    question: null,
  };
  return (
    <div className="xd" data-testid="if-desk" data-market={market.symbol} data-venue="on">
      <FrameHost frame={frame} parts={parts} />
      {dialogs}
      {cancelling && owner ? (
        <CancelAsked
          status={status}
          market={market}
          markets={markets}
          owner={owner}
          run={orders.run}
          account={orders.account}
          asked={cancelling}
          onClose={() => setCancelling(null)}
        />
      ) : null}
    </div>
  );
}
