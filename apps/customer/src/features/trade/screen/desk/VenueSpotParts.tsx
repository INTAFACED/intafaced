import { useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { ActionLimitWarning } from '../../account/AccountMode';
import type { AsOf, VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import {
  FillsTable,
  OrdersTable,
  ReadProblem,
  OutcomeLine,
  VenueHeader,
  type ActionResult,
  type RunAction,
  type VenueAccount,
} from '../../venue/VenueKit';
import { saidBy } from '../../venue/last-said';
import { venueCopy } from '../../venue/venue-copy';
import { venueOrdersCopy } from '../../orders/venue-orders-copy';
import { FrameHost, type ChartLayers, type DeskFrame, type DeskKeys, type DeskParts, type SpotChart } from '../futures/VenueFuturesDesk';
import { RecentOrders } from '../futures/VenueBlotter';
import { limitTimeInForce, useDeskView } from '../futures/desk-view';
import { CancelAsked, type CancelAsk } from './CancelAsked';
import { InPanelHead } from '../perps/InPanelHead';
import { VenueCancelMany, VenueEditOrder } from './VenueOrderChanges';
import { VenueDeadMan } from './VenueDeadMan';
import { SpotStrip } from './SpotStrip';
import { useSpotMarketsAsShown } from './spot-shown-markets';
import { openDeskOn } from './ticket-handoff';
import { VenueDeskTicker } from './VenueDeskTicker';
import { VenueStatement } from './VenueStatement';
import { SpotPendingOrders } from './VenueConditionalOrders';
import { spotVenueCopy } from './venue-copy';
import { spotTicketCopy } from './spot-ticket-copy';
import { usePanelMarket, usePanelRows } from '../perps/panel-market';
import { RowsNote } from '../perps/link-rows';
import { DeskEmpty, useNoneWords } from '../perps/desk-empty';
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

function keptRows<Row extends { symbol: string }>(read: AsOf<Row[]> | null, keep: (symbol: string) => boolean): AsOf<Row[]> | null {
  return read && { ...read, value: read.value.filter((row) => keep(row.symbol)) };
}

function useSpotRows(orders: SpotOrders, onTrade: () => void) {
  const s = spotTicketCopy.useCopy().t;
  const none = useNoneWords();
  const everyRow = usePanelRows()?.showAll;
  const at = usePanelMarket();
  const desktop = useAppProduct() === 'desktop';
  const only = desktop ? at : null;
  const open = saidBy(orders.account.openOrders);
  const shown = only ? keptRows(open.data, (symbol) => symbol === only.symbol) : open.data;
  const resting = open.data?.value ?? null;
  const empty = (kind: 'orders' | 'history') => {
    if (!desktop) return undefined;
    const read = kind === 'orders' ? orders.account.openOrders : orders.account.fills;
    const unread = saidBy<unknown>(read).data === null;
    if (read.failure && unread) return { empty: <ReadProblem failure={read.failure} venueName={orders.status.venue.displayName} /> };
    if (orders.owner && unread)
      return {
        empty: (
          <div className="pd-none" role="status">
            <p>{s(kind === 'orders' ? 'Orders reading' : 'Fills reading')}</p>
          </div>
        ),
      };
    const text = orders.owner ? none(kind, only?.asset) : s(kind === 'orders' ? 'Orders show here' : 'Fills show here');
    return {
      empty: (
        <DeskEmpty
          kind={kind}
          text={text}
          asset={only?.asset ?? orders.market.baseAsset}
          onTrade={onTrade}
          showAll={orders.owner && only ? everyRow : undefined}
        />
      ),
    };
  };
  const table = {
    orders: shown,
    read: { failure: orders.account.openOrders.failure, venueName: orders.status.venue.displayName, said: open.data },
    onCancel: orders.cancel,
    isPerpetual: perpetualIn(orders.markets),
    tagOf: orders.tagOf,
    desk: empty('orders'),
  };
  const note = desktop ? <RowsNote total={open.data?.value.length} shown={shown?.value.length} /> : null;
  return { only, desktop, table, resting, note, empty };
}

function SpotOpenOrders({ orders, onTrade }: { orders: SpotOrders; onTrade: () => void }) {
  const { table, note } = useSpotRows(orders, onTrade);
  return (
    <>
      {note}
      <OrdersTable {...table} />
    </>
  );
}

export function SpotTables({
  orders,
  onTrade,
  tab,
  setTab,
  lastResult,
  editing,
  setEditing,
  selected,
  setSelected,
}: {
  orders: SpotOrders;
  onTrade: () => void;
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
  const s = spotTicketCopy.useCopy().t;
  const words = venueOrdersCopy.useCopy().t;
  const { status, market, markets, owner, account, run, cancel, finished, tagOf } = orders;
  const { only, desktop, table, resting, note, empty } = useSpotRows(orders, onTrade);
  const isPerpetual = perpetualIn(markets);
  const listed = (symbol: string) => (only ? symbol === only.symbol : !isPerpetual(symbol));
  const perpetuals = saidBy(account.positions).data;
  const fills = saidBy(account.fills).data;
  const held = perpetuals ? perpetuals.value.length : 0;
  return (
    <div className="lt-panel" data-testid="venue-bottom">
      <InPanelHead>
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
      </InPanelHead>
      <OutcomeLine result={lastResult} owner={owner} />
      <div className="xd-bottom-tools">
        <a className="lt-link" data-testid="venue-history-link" href="/trade/orders?product=venue">
          {words('historyTitle')}
        </a>
        <VenueStatement status={status} owner={owner} />
      </div>
      <TabPanel id="venue-bottom" value="open" current={tab}>
        {note}
        <OrdersTable
          {...table}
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
        {desktop && owner ? <SpotPendingOrders owner={owner} market={market} markets={markets} only={only?.symbol ?? null} /> : null}
        <VenueDeadMan status={status} owner={owner} run={run} />
        <VenueCancelMany
          orders={resting}
          market={market}
          markets={markets}
          status={status}
          owner={owner}
          run={run}
          selected={(table.orders?.value ?? []).filter((o) => o.venueClientOrderId && selected.has(o.venueClientOrderId))}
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
        {desktop ? (
          <FillsTable fills={keptRows(fills, listed)} tagOf={tagOf} desk={empty('history')} />
        ) : (
          <FillsTable fills={fills} symbol={market.symbol} tagOf={tagOf} />
        )}
        <OrdersTable
          orders={null}
          onCancel={cancel}
          finished={desktop ? finished.filter((order) => listed(order.symbol)) : finished}
          tagOf={tagOf}
        />
      </TabPanel>
      <TabPanel id="venue-bottom" value="positions" current={tab}>
        <p data-testid="venue-positions-na">{t('Positions not applicable')}</p>
        {desktop && held > 0 ? (
          <a className="lt-link" href="/trade/futures" data-testid="spot-perpetual-positions">
            {s('Perpetual positions', { count: held })}
          </a>
        ) : null}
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
  size: (at: number) => void;
}

function spotKeys(
  { openTicket, on, offeredTypes, bestBid, bestAsk, worstOf, fill: fillTicket, focus, sayMissing, size }: SpotTicketKeys,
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
    sizeKey: (at) => {
      needTicket();
      size(at);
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
  access,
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
  access?: 'verify' | 'review';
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
  const { data: open, quiet } = saidBy(orders.account.openOrders);
  const restingOn = (symbol: string) => (open ? open.value.filter((order) => order.symbol === symbol).length : 0);
  const layers: ChartLayers = {
    orders: (host) => chartOrders(host, market),
    lines: [],
    orderLines: [],
    owner,
    position: null,
    positionUnread: false,
    lastKnown: quiet,
    openOrders: restingOn(market.symbol),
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
        <div className="pd-passing">{access ? null : <ActionLimitWarning venueName={status.venue.displayName} />}</div>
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
      shown.symbol === market.symbol
        ? layers
        : {
            ...layers,
            orders: (host) => chartOrders(host, shown),
            openOrders: restingOn(shown.symbol),
            toTicket: elsewhere(shown),
          },
    toTicketOn: (shown) => (shown.symbol === market.symbol ? toTicket : elsewhere(shown)),
    ticket,
    nextStep: null,
    openTicket: ticketKeys.openTicket,
    keys,
    blotter: tables,
    orders: owner ? <SpotOpenOrders orders={orders} onTrade={() => toTicket(ticketKeys.side)} /> : null,
    recentOrders: owner ? (
      <RecentOrders
        owner={owner}
        fills={saidBy(orders.account.fills).data?.value ?? null}
        markets={markets}
        panel={{ venueName: status.venue.displayName, asset: market.baseAsset, onTrade: () => toTicket(ticketKeys.side) }}
      />
    ) : null,
    specs: rules,
    question: null,
  };
  return (
    <div className="xd" data-testid="if-desk" data-market={market.symbol} data-venue="on" data-access={access}>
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
