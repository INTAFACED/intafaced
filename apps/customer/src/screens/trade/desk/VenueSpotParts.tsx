import type { ComponentProps, ReactNode, RefObject } from 'react';
import { flushSync } from 'react-dom';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { ActionLimitWarning } from '../../../features/trade';
import type { VenueMarket, VenueOrder, VenueUp } from '../../../features/trade/venue-api';
import {
  FillsTable,
  OrdersTable,
  OutcomeLine,
  VenueHeader,
  type ActionResult,
  type RunAction,
  type VenueAccount,
} from '../../../features/trade/venue/VenueKit';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { venueOrdersCopy } from '../../../features/trade/orders/venue-orders-copy';
import { navigate } from '../../../app/location';
import { FrameHost, type ChartLayers, type DeskFrame, type DeskKeys, type DeskParts } from '../futures/VenueFuturesDesk';
import { RecentOrders } from '../futures/VenueBlotter';
import type { CancelOutcome } from './OneClick';
import { VenueCancelMany, VenueEditOrder } from './VenueOrderChanges';
import { VenueDeadMan } from './VenueDeadMan';
import { VenueDeskTicker } from './VenueDeskTicker';
import { VenueStatement } from './VenueStatement';
import { spotVenueCopy } from './venue-copy';
import { flowCopy } from './order-flow-copy';
import type { VenueOrderType, VenueSide } from './venue-desk';
import type { TicketHandle } from './VenueSideForm';
import type { ChartOrderHost } from '../../charts/chart-host';
import type { SpotChart } from '../perps/PerpsChart';
import type { TicketFill } from '../futures/VenueTicket';

type SpotTab = 'open' | 'history' | 'positions';

/** What the spot desk's order tables need from the desk: its account's reads, its order keys and its cancel. */
interface SpotOrders {
  status: VenueUp;
  market: VenueMarket;
  /** The venue's listed markets: an order's own market rules when it is changed. */
  markets: readonly VenueMarket[];
  owner: string | null;
  account: VenueAccount;
  run: RunAction;
  cancel: (order: VenueOrder) => Promise<CancelOutcome>;
  /** Orders this page cancelled and the filled orders behind the account's fills, listed as the venue reads them. */
  cancelled: VenueOrder[];
  filled: VenueOrder[];
  tagOf: (clientOrderId: string) => string | undefined;
}

/**
 * The spot desk's tables: Open orders (with the dead man's switch, Cancel many and Edit), Trade history and Positions,
 * the last action's outcome, the order history link and the statement.
 */
export function SpotTables({
  orders: { status, market, markets, owner, account, run, cancel, cancelled, filled, tagOf },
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
      <a className="lt-link" data-testid="venue-history-link" href="/trade/orders?product=venue">
        {words('historyTitle')}
      </a>
      <VenueStatement status={status} owner={owner} />
      <TabPanel id="venue-bottom" value="open" current={tab}>
        <OrdersTable
          orders={account.openOrders.data}
          test={status.test}
          onCancel={(o) => void cancel(o)}
          cancelled={cancelled}
          filled={filled}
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
        <FillsTable fills={account.fills.data} test={status.test} symbol={market.symbol} tagOf={tagOf} />
      </TabPanel>
      <TabPanel id="venue-bottom" value="positions" current={tab}>
        <p data-testid="venue-positions-na">{t('Positions not applicable')}</p>
      </TabPanel>
    </div>
  );
}

/** How the spot desk's trading keys reach its tickets: never a send, only a ticket filled and its review opened. */
interface SpotTicketKeys {
  /** Set by the frame, whose ticket can be off the desk: shows it before a key fills it. */
  openTicket: RefObject<(() => void) | null>;
  side: VenueSide;
  setSide: (side: VenueSide) => void;
  setType: (type: VenueOrderType) => void;
  offeredTypes: readonly VenueOrderType[];
  bestBid: string | null;
  bestAsk: string | null;
  /** A market order's worst price on this side under the owner's protection, or null when it is blank. */
  worstOf: (side: VenueSide) => string | null;
  handles: Record<VenueSide, RefObject<TicketHandle | null>>;
  /** A chart's or book's fill on one side's ticket: with a price, a limit there in review; without, its size alone. Never sent. */
  fill: (side: VenueSide, fill: TicketFill) => void;
}

/**
 * The desk's trading keys on the spot tickets. B and S fill one side's ticket and open its review (a limit at the best
 * price it meets, the ask to buy and the bid to sell, or a market order bounded by the protection); the ticket does
 * nothing while an order has no answer yet. Shift+Q puts focus on the shown ticket's size. A spot desk holds no position:
 * the flatten hold does nothing.
 */
function spotKeys({
  openTicket,
  side: shown,
  setSide,
  setType,
  offeredTypes,
  bestBid,
  bestAsk,
  worstOf,
  handles,
  fill: fillTicket,
}: SpotTicketKeys): {
  keys: DeskKeys;
  toTicket: ChartLayers['toTicket'];
} {
  const needTicket = () => flushSync(() => openTicket.current?.());
  const toTicket = (side: VenueSide, fill?: TicketFill) => {
    needTicket();
    setSide(side);
    if (fill) fillTicket(side, fill);
  };
  const keys: DeskKeys = {
    trade: (side, kind) => {
      toTicket(side);
      if (!offeredTypes.includes(kind)) return;
      setType(kind);
      const at = kind === 'limit' ? (side === 'buy' ? bestAsk : bestBid) : '';
      if (at === null) return;
      handles[side].current?.key(kind, at, kind === 'market' ? worstOf(side) : null);
    },
    focusSize: () => {
      needTicket();
      handles[shown].current?.focus();
    },
    holdFlatten: () => undefined,
    letGoFlatten: () => undefined,
  };
  return { keys, toTicket };
}

/** The spot desk drawn in a frame (the new desk's): its parts handed to the frame once, with the desk's dialogs beside it. */
export function SpotDeskFrame({
  frame,
  orders,
  keys: ticketKeys,
  feeLine,
  timeZone,
  pending,
  account,
  chart,
  chartOrders,
  ticket,
  tables,
  rules,
  dialogs,
}: {
  frame: DeskFrame;
  orders: SpotOrders;
  keys: SpotTicketKeys;
  feeLine: ReactNode;
  timeZone: ComponentProps<typeof VenueDeskTicker>['timeZone'];
  /** The orders with no answer yet, which hold every new order, or what their look-up found: shown on every layout. */
  pending: ReactNode;
  account: ReactNode;
  /** The chart's market, the DOM and "Trade from the chart", which the desk's chart draws on the desk's own market. */
  chart: SpotChart;
  /** Placing and moving orders on the chart itself (J-charts-desk-15), drawn over the chart on the desk's own market. */
  chartOrders: (host: ChartOrderHost | null) => ReactNode;
  ticket: ReactNode;
  tables: ReactNode;
  rules: ReactNode;
  dialogs: ReactNode;
}) {
  const { t } = spotVenueCopy.useCopy();
  const { status, market, markets, owner } = orders;
  const { keys, toTicket } = spotKeys(ticketKeys);
  const goTo = (shown: VenueMarket) => navigate(`/trade/spot/${shown.symbol}`);
  const layers: ChartLayers = {
    orders: chartOrders,
    lines: [],
    orderLines: [],
    owner,
    position: null,
    positionUnread: false,
    openOrders: orders.account.openOrders.data?.value.length ?? 0,
    toTicket,
  };
  const parts: DeskParts = {
    kind: 'spot',
    status,
    market,
    perps: markets.filter((m) => m.kind === 'spot'),
    choose: (symbol) => navigate(`/trade/spot/${symbol}`),
    header: (
      <>
        <VenueHeader status={status} title={t('Spot on venue', { symbol: market.symbol })} feeLine={feeLine} />
        <VenueDeskTicker market={market} timeZone={timeZone} />
      </>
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
    layersFor: (shown) => (shown.symbol === market.symbol ? layers : { ...layers, orders: undefined, toTicket: () => goTo(shown) }),
    toTicketOn: (shown) => (shown.symbol === market.symbol ? toTicket : () => goTo(shown)),
    ticket,
    nextStep: null,
    openTicket: ticketKeys.openTicket,
    keys,
    blotter: tables,
    orders: owner ? (
      <OrdersTable
        orders={orders.account.openOrders.data}
        test={status.test}
        onCancel={(o) => void orders.cancel(o)}
        cancelled={orders.cancelled}
        filled={orders.filled}
        tagOf={orders.tagOf}
      />
    ) : null,
    recentOrders: owner ? (
      <RecentOrders
        owner={owner}
        fills={orders.account.fills.data?.value ?? null}
        test={status.test}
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
    </div>
  );
}

/** The chart's market (J-charts-desk-14): the venue's spot pairs, the desk moving to the one picked; none with one pair. */
export function ChartMarketSelect({ market, markets }: { market: VenueMarket; markets: readonly VenueMarket[] }) {
  const f = flowCopy.useCopy().t;
  const spotMarkets = markets.filter((m) => m.kind === 'spot');
  return spotMarkets.length > 1 ? (
    <label className="lt-field">
      <span>{f('Chart market')}</span>
      <select value={market.symbol} onChange={(event) => navigate(`/trade/spot/${event.target.value}`)}>
        {spotMarkets.map((m) => (
          <option key={m.symbol} value={m.symbol}>
            {m.symbol}
          </option>
        ))}
      </select>
    </label>
  ) : null;
}
