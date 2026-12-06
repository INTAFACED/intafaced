import { ActionLimitWarning } from '../../../features/trade';
import { useCallback, useContext, useMemo, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../app/location';
import { useVenueMarketStates, useVenueTickers } from '../../../data';
import { isVerifyFirst } from '../../../shared/api';
import { VerifyFirstNote } from '../../../shared/verify-first';
import { venueMarketNamed } from '../desk/market';
import '../desk/venue-widgets.css';
import { Button } from '@intafaced/ui/lit';
import { parseAmount } from '../../../shared/money';
import type { VenueMode } from '../../../features/trade/use-venue-mode';
import { publicMarkets, UnverifiedContext, useUnverified } from '../../../features/trade/venue/public-reads';
import { useFreshAsOf, useVenueRead } from '../../../features/trade/venue/shared-read';
import { useWhenSet } from '../../../shared/outside';
import { holdInView } from '../../../shared/hold-in-view';
import type { FlattenHoldHandle } from './VenueFlatten';
import {
  canonicalDecimal,
  draftId,
  keys,
  leverageBpsOf,
  leverageTimes,
  type VenueFill,
  type VenueGatedContract,
  type VenueIntent,
  type VenueMarginMode,
  type VenueMarket,
  type VenueOrder,
  type VenuePosition,
  type VenueUp,
} from '../../../features/trade/venue-api';
import {
  AsOfLine,
  BalancesPanel,
  OutcomeLine,
  ReadProblem,
  TestMark,
  VENUE_POLL_MS,
  VenueFrame,
  VenueHeader,
  WalletBar,
  heldKeys,
  DeskSigningContext,
  keepsDraft,
  useAsOfText,
  useOwner,
  useOwnMadeWalletConnectedOnEveryDevice,
  useTradingAddress,
  reloadVenueAccount,
  useVenueAccount,
  useVenueActions,
  useVenueApi,
  type ActionResult,
  type RunAction,
  type VenueAccount,
} from '../../../features/trade/venue/VenueKit';
import { VenueSessionPanel, useDeskSession } from '../../../features/trade/venue/VenueSession';
import { AllVenuesPositions } from '../../../features/trade/positions/AllVenuesPositions';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { VenueRoutes } from './VenueRoutes';
import { VenueCollateral, VenueTiers } from './VenueRisk';
import { ExitLines } from './ExitLines';
import { feeBasis, netAt } from './exit-figures';
import { withOwnRates, type FeeWait } from './own-rates';
import { useBreakeven } from './use-breakeven';
import { positionLines, restingLines } from './risk-strip';
import type { ChartOrderLine } from '../chart/PriceChart';
import { ChartLookContext, drawsOrderKind, orderKindOf } from '../../charts/chart-look';
import { chartLineOf, openOrderLines } from './chart-lines';
import type { ChartOrderHost } from '../../charts/chart-host';
import { NextStep } from './NextStep';
import { TicketPreview } from './TicketPreview';
import { VenueAccount as VenueAccountPanel } from './VenueAccount';
import { BetaMoveQuestion } from '../../../app/BetaMoveQuestion';
import { betaRooms } from '../../../app/beta-volt';
import { EntryExits } from './EntryExits';
import { Ticket, type TicketFill, type TicketHandle } from './VenueTicket';
import { useDeskView, type DeskEvents } from './desk-view';
import { Blotter, RecentOrders } from './VenueBlotter';
import { DeskEmpty } from '../perps/desk-empty';
import { VenueRiskRow, type VenueRiskRowProps } from './VenueRiskRow';
import { ContractStrip, MarketRules } from './VenueContractRules';

export { percentOf, totalToCommit } from './VenueTicket';
export { closeMarketPrice, closeWorstPrice } from './VenueBlotter';

const MODES: readonly VenueMarginMode[] = ['isolated', 'cross'];

/**
 * The desk's parts, each a widget wired once in `Contracts`, for the frame to lay out: the perp desk (screens/trade/perps)
 * docks them in its own columns.
 */
export interface DeskParts {
  /** The kind of market the desk trades: the venue's perpetuals (the futures desk) or its spot pairs (the spot desk). */
  kind: 'perpetual' | 'spot';
  status: VenueUp;
  market: VenueMarket;
  /**
   * The markets of the desk's kind the venue lists, to pick the desk's market from: every perpetual on the futures desk,
   * every spot pair on the spot desk. (Named `perps` while the perp desk's open work lands; renamed after.)
   */
  perps: readonly VenueMarket[];
  /** Moves the desk, every panel with it, to the market with this symbol. */
  choose: (symbol: string) => void;
  /** The venue's header: its name, trading mode and the email notice. */
  header: React.ReactNode;
  /**
   * The market's own strip, where the desk's chart does not name it (the spot desk: its pair, its trading mode and
   * session lines). On a phone the frame draws it above the part it shows, so every part names the market; wide, under
   * the header (intafaced issue 13564).
   */
  ticker?: React.ReactNode;
  /** The action limit warning and a markets read problem, above the desk. */
  alerts: React.ReactNode;
  /** Every market the venue lists, spot included (the new desk's market search and watchlists). */
  listing: VenueMarket[];
  /** The connected wallet the venue account belongs to, or null with none. */
  owner: string | null;
  /** The risk strip and the flatten hold (VenueRiskRow): the account panel's totals. */
  totals: React.ReactNode;
  /**
   * The desk's own account panel, drawn with the totals: on a layout with no account panel, the panel that holds the
   * totals draws it. Absent, the frame's account panel (AccountInfo) with the totals.
   */
  account?: (figures: React.ReactNode) => React.ReactNode;
  /**
   * The spot desk's own parts of the chart (`SpotChart`: the chart's market, the DOM, "Trade from the chart"), drawn by the
   * chart on the desk's own market; absent on the futures desk.
   */
  spotChart?: SpotChart;
  /**
   * The layers a chart on `shown` draws, from the account's record as it is `now`. A panel that draws them reads the
   * record itself (`useDeskLayers`), so a change to it redraws that panel, not the desk.
   */
  layersFor: (shown: VenueMarket, now: AccountNow) => ChartLayers;
  /** Brings the ticket up on a side for `shown`, moving the desk to it first when it is another market. */
  toTicketOn: (shown: VenueMarket) => ChartLayers['toTicket'];
  ticket: React.ReactNode;
  /** The one key this person presses next before they can trade (NextStep), or nothing once they can. */
  nextStep: React.ReactNode;
  /**
   * Set by a frame whose ticket can be off the desk or hidden: shows it. Every key that brings the ticket up (the book's
   * Long and Short, a price on the ladder, an empty tab's Trade, the trading keys) calls it first, and the ticket is drawn
   * at once, so that key fills it.
   */
  openTicket: RefObject<(() => void) | null>;
  /**
   * What the perp desk's trading keys do: each only fills the ticket and opens its review, puts focus on its size,
   * or starts and lets go of the flatten hold. None sends an order.
   */
  keys: DeskKeys;
  /** The positions, orders and history tabs (Blotter), the routes and the venue account. */
  blotter: React.ReactNode;
  /** The open orders alone, the same list as the blotter's Orders tab; null with no wallet. */
  orders: React.ReactNode;
  /** The wallet's last orders, every status (the blotter's History lists them too); null with no wallet. */
  recentOrders: React.ReactNode;
  /** The contract's fixed specs, the gated list, the market's rules and its margin tiers. */
  specs: React.ReactNode;
  /** The beta's closing question once the tester has closed a trade, else null: a strip the frame draws above its panels. */
  question: React.ReactNode;
}

/**
 * What the frame's chart panel (screens/trade/perps/PerpsChart) draws over itself and beside it: the draggable exit lines,
 * the position's lines, the wallet, the position on this market, its open orders' count and the keys that bring the ticket up on a side.
 */
export interface ChartLayers {
  orders: ((host: ChartOrderHost | null) => React.ReactNode) | undefined;
  lines: readonly ChartOrderLine[];
  /** The person's other open orders on this market (not the position's stop and target), each a line of its kind. */
  orderLines: readonly ChartOrderLine[];
  owner: string | null;
  position: VenuePosition | null;
  /** The positions read has no answer (loading, or failed with nothing kept): "no position" would be a guess. */
  positionUnread: boolean;
  openOrders: number;
  /** Brings the ticket up on a side; with a fill, its size too, and with a price, a limit order there in review. */
  toTicket: (side: 'buy' | 'sell', fill?: TicketFill) => void;
  /**
   * The flatten hold on this market alone, as the F key holds it over this panel: its position closed and its open orders
   * cancelled once held 0.65 s; letting go earlier sends nothing. Absent where the desk has no flatten (spot).
   */
  flatten?: { hold: () => void; letGo: () => void };
}

/**
 * The spot desk's chart: the redesign's chart with Buy and Sell where futures says Long and Short, the venue's
 * last price, best bid and ask and their time over the candles, the interval keys, no position figures (a spot desk holds
 * none), and the book's and trades' rows marked as the spot journeys read them. Buy and Sell only bring the ticket up;
 * nothing on the chart sends an order but "Trade from the chart" with instant placement on, as before.
 */
export interface SpotChart {
  /** On the chart's own bar: the chart's market and the DOM's key (J-charts-desk-14). */
  tools?: React.ReactNode;
  /** Under the chart: "Trade from the chart" and the DOM, when it is open (J-charts-desk-14). */
  below?: React.ReactNode;
  /** A book level or a print clicked: its price on the limit tickets, the sizes kept, nothing reviewed or sent. */
  onPickPrice?: (price: string) => void;
}

/** The account's record the chart's layers are drawn from. */
export interface AccountNow {
  positions: VenuePosition[];
  /** False while the positions read has no answer: `positions` is then empty because nothing was read, not because none are held. */
  positionsAnswered: boolean;
  orders: VenueOrder[];
  fills: VenueFill[];
}

const NONE = Object.freeze([]) as never[];
const nowOf = (account: Pick<VenueAccount, 'positions' | 'openOrders' | 'fills'>): AccountNow => ({
  positions: account.positions.data?.value ?? NONE,
  positionsAnswered: account.positions.data !== null,
  orders: account.openOrders.data?.value ?? NONE,
  fills: account.fills.data?.value ?? NONE,
});

/** The chart layers on `shown`, from the account's record read here: only the panel that draws them redraws when it changes. */
function useDeskLayers(parts: Pick<DeskParts, 'owner' | 'layersFor'>, shown: VenueMarket): ChartLayers {
  return parts.layersFor(shown, nowOf(useVenueAccount(parts.owner, { positions: true })));
}

/** Draws `children` with the chart layers on `shown` (useDeskLayers). */
export function WithLayers({
  parts,
  shown,
  children,
}: {
  parts: Pick<DeskParts, 'owner' | 'layersFor'>;
  shown: VenueMarket;
  children: (layers: ChartLayers) => React.ReactNode;
}) {
  return <>{children(useDeskLayers(parts, shown))}</>;
}

export interface DeskKeys {
  /**
   * A market order, or a limit at the best price it meets, on the ticket with its review open; with `on`, on that market
   * (the chart, ladder or asset panel in use), the desk moving to it first as the ladder's prices do.
   */
  trade: (side: 'buy' | 'sell', type: 'market' | 'limit', on?: VenueMarket) => void;
  focusSize: () => void;
  /** The flatten hold; with a market, that market's open orders and position alone. */
  holdFlatten: (only?: string) => void;
  letGoFlatten: () => void;
}

/** A layout of the desk's parts, drawn in a component of its own (FrameHost). */
export type DeskFrame = (parts: DeskParts) => React.ReactNode;

/** The futures desk in venue mode: every perpetual the venue lists, on the customer's own venue account. */
export function VenueFuturesDesk({
  mode,
  symbol,
  frame,
}: {
  mode: Extract<VenueMode, { mode: 'on' }>;
  symbol: string | null;
  frame: DeskFrame;
}) {
  return (
    <VenueFrame mode={mode}>
      <Desk status={mode.status} requested={symbol} frame={frame} />
    </VenueFrame>
  );
}

function Desk({
  status,
  requested,
  frame,
}: {
  status: Extract<VenueMode, { mode: 'on' }>['status'];
  requested: string | null;
  frame: DeskFrame;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const markets = useVenueRead((signal) => venue.markets(signal), 'venue-markets', 5_000);
  const lastListing = useRef<VenueMarket[] | null>(null);
  if (markets.data) lastListing.current = markets.data.value;
  const kept = lastListing.current;
  const listing = markets.data?.value ?? (kept && markets.failure ? kept.map(withoutFigures) : null);
  if (!status.available) {
    return (
      <div data-testid="if-futures" className="lt-stack" data-venue="on">
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-down">
          {v('Venue unavailable', { detail: status.refusal.detail })}
        </p>
      </div>
    );
  }
  const perps = (listing ?? []).filter((m) => m.kind === 'perpetual');
  const down = markets.failure?.code === 'trade.venue.venue_down';
  const header = <VenueHeader status={status} title={t('Futures on venue')} />;
  const unread = !markets.data && !kept && markets.failure !== null && !isVerifyFirst(markets.failure);
  const alerts = (
    <>
      <ActionLimitWarning venueName={status.venue.displayName} />
      {down || markets.failure ? <ReadProblem failure={markets.failure} venueName={status.venue.displayName} /> : null}
      {markets.failure && !isVerifyFirst(markets.failure) ? <MarketsUnread degraded={unread} reload={markets.reload} /> : null}
    </>
  );
  if (listing && perps.length > 0)
    return (
      <div data-testid="if-futures" className="xd" data-venue="on">
        <Contracts status={status} listing={listing} perps={perps} requested={requested} header={header} alerts={alerts} frame={frame} />
      </div>
    );
  const refused = (
    <div data-testid="if-futures" className="lt-stack" data-venue="on">
      {header}
      {alerts}
      {/* The contracts band: its titles and lists keep the desk's inner margin. */}
      <div className="lt-stack">
        {markets.data && perps.length === 0 ? (
          <section className="lt-panel" aria-label={t('Contracts')} data-testid="venue-contracts">
            <h2 className="lt-panel-title">{t('Contracts')}</h2>
            <div data-testid="venue-no-contract">
              <p>{t('No contract')}</p>
              <p className="lt-quiet">{t('No contract reason', { venue: status.venue.displayName })}</p>
            </div>
          </section>
        ) : null}
        <GatedList status={status} />
      </div>
    </div>
  );
  if (!markets.data && !markets.failure)
    return (
      <div data-testid="if-futures" className="lt-stack" data-venue="on">
        {alerts}
        <div role="status" aria-busy="true" data-testid="venue-markets-reading">
          <Skeleton shape="chart" />
        </div>
      </div>
    );
  if (!markets.data && markets.failure && isVerifyFirst(markets.failure))
    return <UnverifiedDesk status={status} requested={requested} frame={frame} header={header} refused={refused} />;
  if (!markets.data)
    return (
      <PublicListingDesk
        status={status}
        requested={requested}
        frame={frame}
        header={header}
        alerts={alerts}
        refused={
          <div data-testid="if-futures" className="lt-stack" data-venue="on">
            {alerts}
            <GatedList status={status} />
          </div>
        }
      />
    );
  return refused;
}

/**
 * The markets read's failure, said plainly with Try again. `degraded`: nothing was kept from an earlier answer, so
 * the desk stands on the venue's public market list (PublicListingDesk), its positions, orders, Close and Cancel kept, and
 * new orders wait for the list.
 */
function MarketsUnread({ degraded, reload }: { degraded: boolean; reload: () => void }) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <div className="lt-row" role="status" data-testid="venue-markets-unread">
      <p className="lt-quiet">{t(degraded ? 'Markets unread degraded' : 'Markets unread kept')}</p>
      <Button tone="secondary" onClick={reload} data-testid="venue-markets-retry">
        {t('Markets try again')}
      </Button>
    </div>
  );
}

/**
 * The desk whose own markets read failed with nothing kept: the frame drawn from the venue's public market list
 * (`/venue/market-states`, the specs alone), so the positions and open orders stay with their Close and Cancel keys, and
 * the ticket waits for the full list. `refused` while the public list doesn't answer either.
 */
function PublicListingDesk({
  status,
  requested,
  frame,
  header,
  alerts,
  refused,
}: {
  status: VenueUp;
  requested: string | null;
  frame: DeskFrame;
  header: React.ReactNode;
  alerts: React.ReactNode;
  refused: React.ReactNode;
}) {
  const states = useVenueMarketStates();
  const tickers = useVenueTickers();
  if (states.status === 'loading')
    return (
      <div data-testid="if-futures" className="lt-stack" data-venue="on">
        {alerts}
        <div role="status" aria-busy="true" data-testid="venue-markets-reading">
          <Skeleton shape="chart" />
        </div>
      </div>
    );
  const listing = states.status === 'ready' ? publicMarkets(states.data, tickers.status === 'ready' ? tickers.data : null) : [];
  const perps = listing.filter((m) => m.kind === 'perpetual');
  if (perps.length === 0) return refused;
  return (
    <div data-testid="if-futures" className="xd" data-venue="on" data-listing="public">
      <Contracts
        status={status}
        listing={listing}
        perps={perps}
        requested={requested}
        header={header}
        alerts={alerts}
        frame={frame}
        ordersWait
      />
    </div>
  );
}

/**
 * The desk for a person who has not verified their identity: the venue's public markets, chart and book, with trading closed
 * and verification as the next step. `refused` while the public markets don't answer.
 */
function UnverifiedDesk({
  status,
  requested,
  frame,
  header,
  refused,
}: {
  status: VenueUp;
  requested: string | null;
  frame: DeskFrame;
  header: React.ReactNode;
  refused: React.ReactNode;
}) {
  const states = useVenueMarketStates();
  const tickers = useVenueTickers();
  if (states.status === 'loading')
    return (
      <div role="status" aria-busy="true">
        <Skeleton shape="chart" />
      </div>
    );
  const listing = states.status === 'ready' ? publicMarkets(states.data, tickers.status === 'ready' ? tickers.data : null) : [];
  const perps = listing.filter((m) => m.kind === 'perpetual');
  if (perps.length === 0) return refused;
  return (
    <UnverifiedContext.Provider value={true}>
      <div data-testid="if-futures" className="xd" data-venue="on">
        <Contracts status={status} listing={listing} perps={perps} requested={requested} header={header} alerts={null} frame={frame} />
      </div>
    </UnverifiedContext.Provider>
  );
}

/** A market with every live figure taken out: its specs alone, for a desk whose markets read has gone stale. */
function withoutFigures(market: VenueMarket): VenueMarket {
  return {
    ...market,
    mark: { known: false },
    funding: { known: false },
    feed: { known: false },
    ...(market.openInterest ? { openInterest: { known: false } } : {}),
    ...(market.priceBand ? { priceBand: { known: false } } : {}),
  };
}

/**
 * J-derivatives-01 #2: every contract marked open or blocked for this account, with each reason as svc-trade's gated list
 * names it (the region and level gate, our builder fee, our listing, the venue's own state). It reads on its own, so a
 * person the region or level gate blocks still sees why. Drawn as one compact strip so the order ticket stays above the fold.
 */
function GatedList({ status }: { status: VenueUp }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const asOfText = useAsOfText();
  const gated = useVenueRead((signal) => venue.gatedList(signal), 'venue-gated-list', 5_000);
  const gatedAt = useFreshAsOf(gated.data);
  const rows: VenueGatedContract[] = gated.data?.value ?? [];
  return (
    <section className="lt-panel" aria-label={t('Gated list')} data-testid="venue-gated-list">
      <div className="lt-row lt-row-between">
        <h2 className="lt-panel-title">
          {t('Gated list')} <TestMark test={status.test} />
        </h2>
        {gatedAt ? (
          <p className="lt-quiet" data-testid="venue-gated-as-of">
            {asOfText(gatedAt)}
          </p>
        ) : null}
      </div>
      <ReadProblem failure={gated.failure} venueName={status.venue.displayName} />
      <ul className="lt-toolbar">
        {rows.map((c) => (
          <li key={c.symbol} data-testid="venue-gate" data-symbol={c.symbol} data-open={c.open ? 'true' : 'false'}>
            <strong>{c.symbol}</strong> <span data-testid="venue-gate-state">{c.open ? t('Gated open') : t('Gated blocked')}</span>
            {c.blockers.length > 0 ? (
              <ul className="lt-stack-tight">
                {c.blockers.map((b) => (
                  <li key={b.code} data-code={b.code}>
                    {b.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Tells the desk what an order came to; any other action's answer is its own panel's alone. */
function tellAnswer(events: DeskEvents | undefined, intent: VenueIntent, answer: Promise<ActionResult>): Promise<ActionResult> {
  if (events && (intent.kind === 'place_order' || intent.kind === 'place_orders')) void answer.then(events.answered, () => undefined);
  return answer;
}

/**
 * The perps desk: its market, its signing and its widgets, handed to the frame as parts. A venue that is down is
 * named above; its controls still answer, each with the venue's typed refusal and nothing sent.
 */
function Contracts({
  status,
  listing,
  perps: listedPerps,
  requested,
  header,
  alerts,
  frame,
  ordersWait = false,
}: {
  status: VenueUp;
  listing: VenueMarket[];
  perps: VenueMarket[];
  requested: string | null;
  header: React.ReactNode;
  alerts: React.ReactNode;
  frame: DeskFrame;
  /** The listing is the venue's public one, specs alone (PublicListingDesk): no new order is offered until the full list reads. */
  ordersWait?: boolean;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const listed = (symbol: string | null) => venueMarketNamed(listedPerps, symbol)?.symbol;
  const [chosen, setChosen] = useState<string>(listed(requested) ?? listedPerps[0]!.symbol);
  const [unlisted, setUnlisted] = useState<string | null>(requested !== null && !listed(requested) ? requested : null);
  const [addressed, setAddressed] = useState(requested);
  if (addressed !== requested) {
    setAddressed(requested);
    if (requested !== null && !listed(requested)) {
      setUnlisted(requested);
      setChosen(listedPerps[0]!.symbol);
    } else if (requested !== chosen) {
      setUnlisted(null);
      setChosen(listed(requested) ?? listedPerps[0]!.symbol);
    }
  }
  if (!listed(chosen)) {
    setUnlisted(chosen);
    setChosen(listedPerps[0]!.symbol);
  }
  const addressTo = (symbol: string, replace = false) => {
    const search = new URLSearchParams(location.search);
    search.set('symbol', symbol);
    navigate(`${location.pathname}?${search.toString()}${location.hash}`, replace);
  };
  const choose = (symbol: string) => {
    setChosen(symbol);
    setUnlisted(null);
    addressTo(symbol);
  };
  const shownSymbol = (listedPerps.find((m) => m.symbol === chosen) ?? listedPerps[0]!).symbol;
  useWhenSet(requested !== null && listed(requested) !== requested ? shownSymbol : null, (symbol) => addressTo(symbol, true));
  useOwnMadeWalletConnectedOnEveryDevice();
  const unverified = useUnverified();
  const connected = useOwner();
  const owner = unverified ? null : connected;
  const { perps, feeWait } = useOwnRates(listedPerps, owner, status.venue.id);
  const market = perps.find((m) => m.symbol === shownSymbol) ?? perps[0]!;
  const { hideBalances, events } = useDeskView();
  const reloadAccount = useCallback(() => reloadVenueAccount(owner, { positions: true }), [owner]);
  const entryExits = owner ? <EntryExits owner={owner} /> : null;
  useWhenSet(events ?? null, (desk) => desk.ready());
  const fillSounds = owner && events ? <FillSounds owner={owner} events={events} /> : null;
  // A venue whose orders a trading session's key signs (status `tradesSignedBy`): the desk signs with this tab's live key.
  const session = useDeskSession(owner, status);
  const actions = useVenueActions(owner, session.signing);
  const run: RunAction = (intent, opts) => tellAnswer(events, intent, actions.run(intent, opts));
  const resend: typeof actions.resend = (intent, opts) => tellAnswer(events, intent, actions.resend(intent, opts));
  // A venue a session key signs, with no live session in this tab: nothing can be sent until one starts.
  const needsSession = session.on && session.signing.live === null;
  const flattenKeys = useMemo(() => (owner ? heldKeys(owner) : null), [owner]);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const ticketRef = useRef<HTMLDivElement | null>(null);
  const openTicket = useRef<(() => void) | null>(null);
  const needTicket = () => flushSync(() => openTicket.current?.());
  const holdTicket = () => {
    if (ticketRef.current && !ticketRef.current.closest('[data-trading-keys]')) holdInView(ticketRef.current);
  };
  const breakeven = useBreakeven(owner ?? '', reloadAccount, session.signing);
  const ticketHandle = useRef<TicketHandle | null>(null);
  const pendingTicket = useRef<((h: TicketHandle) => void) | null>(null);
  const takeTicket = useCallback((h: TicketHandle | null) => {
    ticketHandle.current = h;
    const pending = pendingTicket.current;
    if (!h || !pending) return;
    pendingTicket.current = null;
    pending(h);
  }, []);
  const toTicket = (s: 'buy' | 'sell', fill?: TicketFill) => {
    needTicket();
    setSide(s);
    if (fill) ticketHandle.current?.fill(s, fill);
    holdTicket();
  };
  const flattenHold = useRef<FlattenHoldHandle | null>(null);
  const keys: DeskKeys = {
    trade: (s, type, on) => {
      needTicket();
      setSide(s);
      if (on && on.symbol !== market.symbol) {
        pendingTicket.current = (h) => h.key(s, type);
        choose(on.symbol);
        holdTicket();
        return;
      }
      holdTicket();
      ticketHandle.current?.key(s, type);
    },
    focusSize: () => {
      needTicket();
      holdTicket();
      ticketHandle.current?.focusSize();
    },
    holdFlatten: (only) => flattenHold.current?.start(only ?? market.symbol),
    letGoFlatten: () => flattenHold.current?.stop(),
  };
  const toTicketOn = (shown: VenueMarket) => (s: 'buy' | 'sell', fill?: TicketFill) => {
    if (shown.symbol === market.symbol) return toTicket(s, fill);
    needTicket();
    pendingTicket.current = fill ? (h) => h.fill(s, fill) : null;
    setSide(s);
    choose(shown.symbol);
    holdTicket();
  };
  const placeAgain = (order: VenueOrder, fill: TicketFill) => {
    const listed = perps.find((m) => m.symbol === order.symbol);
    return listed ? () => toTicketOn(listed)(order.side, fill) : null;
  };
  const unlistedNotice = unlisted ? <UnlistedNotice owner={owner} unlisted={unlisted} shown={market.symbol} /> : null;
  const toTicketField = () => {
    needTicket();
    holdTicket();
    ticketRef.current?.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')?.focus({ preventScroll: true });
  };
  const riskRow: AccountRowBase = {
    status,
    perps,
    market,
    owner,
    run,
    heldKey: (id: string) => flattenKeys?.get(id),
    onSettled: reloadAccount,
    flattenHold,
  };
  const look = useContext(ChartLookContext);
  const layersFor = (
    shown: VenueMarket,
    { positions: positionsNow, positionsAnswered, orders: ordersNow, fills: fillsNow }: AccountNow,
  ): ChartLayers => {
    const heldThere = positionsNow.find((p) => p.symbol === shown.symbol && parseAmount(p.size) > 0n) ?? null;
    const position = positionsNow.find((p) => p.symbol === shown.symbol);
    return {
      orders: owner
        ? (host) => (
            <ExitLines
              host={host}
              market={shown}
              owner={owner}
              position={heldThere}
              openOrders={ordersNow}
              basis={heldThere ? basisIn(heldThere, fillsNow, perps, status) : null}
              movesInPlace={status.movesTriggersInPlace === true}
              breakeven={(symbol) => void breakeven.run(symbol, 'chart')}
              breakevenBusy={breakeven.busy}
              breakevenNote={breakeven.noteAt('chart', shown.symbol)}
              onChanged={reloadAccount}
            />
          )
        : undefined,
      lines: positionLines(position, ordersNow)
        // With a wallet, the stop and target are the draggable lines the venue holds (ExitLines), drawn once.
        .filter((line) => !owner || (line.kind !== 'stop' && line.kind !== 'target'))
        .filter((line) => (line.order ? drawsOrderKind(look, orderKindOf(line.order)) : look.openPositions))
        .map((line) => chartLineOf(line, t, position, look.pnlUnit))
        .concat(
          restingLines(
            shown.symbol,
            ordersNow.filter((o) => drawsOrderKind(look, orderKindOf(o))),
          ).map((o) => ({
            price: o.price,
            side: o.side,
            title: t(o.side === 'buy' ? 'Line order buy' : 'Line order sell', { size: o.size }),
          })),
        ),
      orderLines: openOrderLines(shown.symbol, position, ordersNow, look, t),
      owner,
      position: heldThere,
      positionUnread: !positionsAnswered,
      openOrders: ordersNow.filter((o) => o.symbol === shown.symbol).length,
      toTicket: toTicketOn(shown),
      flatten: { hold: () => keys.holdFlatten(shown.symbol), letGo: keys.letGoFlatten },
    };
  };
  const ticket = unverified ? (
    <div className="lt-stack" ref={ticketRef}>
      <VerifyFirstNote />
    </div>
  ) : ordersWait ? (
    <div className="lt-stack" ref={ticketRef} data-testid="venue-ticket-waits">
      <p className="lt-quiet">{t('Ticket waits for markets')}</p>
      <WalletBar />
      {owner ? <VenueSessionPanel session={session} owner={owner} status={status} /> : null}
    </div>
  ) : (
    <div className="lt-stack" ref={ticketRef}>
      {/* No wallet yet: the order form with its one step, connecting it; then the wallet. Connected: the ticket
          comes first, the wallet under it; with no live trading session on a venue a session signs, starting one
          comes first and the ticket waits for it. */}
      {owner ? null : (
        <TicketPreview key={`p:${market.symbol}`} status={status} market={market} side={side} setSide={setSide} handle={takeTicket} />
      )}
      {owner ? null : <WalletBar />}
      {owner && needsSession ? <VenueSessionPanel session={session} owner={owner} status={status} /> : null}
      {owner ? (
        <TicketRead
          key={`t:${market.symbol}`}
          status={status}
          market={market}
          owner={owner}
          run={run}
          resend={resend}
          side={side}
          setSide={setSide}
          disabled={needsSession}
          feeWait={feeWait}
          handle={takeTicket}
        />
      ) : null}
      {owner ? <WalletBar /> : null}
      {owner && !needsSession ? <VenueSessionPanel session={session} owner={owner} status={status} /> : null}
      {owner && market.marginAccount?.known ? (
        <MarketMarginStep key={`mm:${market.symbol}`} market={market} owner={owner} run={run} test={status.test} />
      ) : null}
      {owner ? <MarginStep key={market.symbol} market={market} owner={owner} run={run} test={status.test} disabled={false} /> : null}
      {owner ? <TicketBalances owner={owner} market={market} status={status} hidden={hideBalances} /> : null}
    </div>
  );
  const blotterProps = (wallet: string) => ({
    status,
    market,
    perps,
    owner: wallet,
    run,
    onBreakeven: (symbol: string) => void breakeven.run(symbol, 'row'),
    breakevenBusy: breakeven.busy,
    breakevenNote: (symbol: string) => breakeven.noteAt('row', symbol),
    desk: { onTrade: toTicketField, allVenues: <AllVenuesPositions status={status} run={run} /> },
  });
  const question = betaRooms() ? <BetaMoveFromReads owner={owner} /> : null;
  const blotter = (
    <div className="lt-stack">
      {owner ? (
        <BlotterRead {...blotterProps(owner)} />
      ) : (
        <section className="lt-panel pd-blotter" aria-label={t('Positions')}>
          <h2 className="lt-panel-title">{t('Positions')}</h2>
          <DeskEmpty kind="positions" text={t('Positions show here')} asset={market.baseAsset} onTrade={toTicketField} />
        </section>
      )}
      {owner && status.routes ? <PrimaryLeverageRoutes symbol={market.symbol} owner={owner} side={side} run={run} /> : null}
      {owner ? <VenueAccountPanel status={status} owner={owner} /> : null}
    </div>
  );
  const specs = (
    <div className="lt-stack">
      {/* The contract's fixed specs sit under the positions: the top of the desk is for prices and risk. */}
      <ContractStrip market={market} test={status.test} />
      <GatedList status={status} />
      <MarketRules market={market} venueName={status.venue.displayName} test={status.test} />
      <VenueTiers market={market} venueName={status.venue.displayName} test={status.test} />
    </div>
  );
  return (
    <DeskSigningContext.Provider value={session.signing}>
      <FrameHost
        frame={frame}
        parts={{
          kind: 'perpetual',
          status,
          market,
          perps,
          choose,
          header,
          alerts: (
            <>
              {alerts}
              {unlistedNotice}
              {entryExits}
            </>
          ),
          listing,
          owner,
          totals: <AccountRow {...riskRow} />,
          layersFor,
          toTicketOn,
          ticket,
          nextStep: <NextStep owner={owner} startTrading={needsSession && session.read ? toTicketField : null} />,
          openTicket,
          keys,
          blotter,
          orders: owner ? <BlotterRead {...blotterProps(owner)} only="orders" /> : null,
          recentOrders: owner ? (
            <RecentOrdersRead
              owner={owner}
              test={status.test}
              panel={{ venueName: status.venue.displayName, asset: market.baseAsset, onTrade: toTicketField, placeAgain }}
            />
          ) : null,
          specs,
          question,
        }}
      />
      {fillSounds}
    </DeskSigningContext.Provider>
  );
}

/**
 * Draws the frame as a component of its own: what the frame holds (its dialogs, its drag, the alerts it opens) redraws the
 * frame, not `Contracts` and every part with it. It is called, not mounted by its type, so a frame passed inline keeps its
 * state across the desk's redraws.
 */
export function FrameHost({ frame, parts }: { frame: DeskFrame; parts: DeskParts }) {
  return <>{frame(parts)}</>;
}

/** How often the desk reads the account's fee rates: a tier moves with days of volume, not seconds. */
const FEE_TIER_POLL_MS = 60_000;
const FEE_TIER_RETRY_MS = 10_000;

/**
 * The listed perpetuals with the person's own fee rates where the listing names none (`own-rates.ts`): read from the
 * venue's `/fee-tier` answer for their address, the same read the account panel's fees tab shares.
 */
function useOwnRates(perps: VenueMarket[], owner: string | null, venueId: string): { perps: VenueMarket[]; feeWait: FeeWait | null } {
  const venue = useVenueApi();
  const needed = owner !== null && perps.some((m) => !m.makerFeeBps.known || !m.takerFeeBps.known);
  const tier = useVenueRead(
    (signal) => (needed && owner ? venue.feeTier(owner, signal, venueId) : Promise.resolve(null)),
    needed ? `acct-tier:${venueId}:${owner}` : 'acct-tier:off',
    FEE_TIER_POLL_MS,
    undefined,
    FEE_TIER_RETRY_MS,
  );
  const own = needed ? (tier.data?.value.account?.perpetual ?? null) : null;
  const priced = useMemo(() => withOwnRates(perps, own), [perps, own]);
  return { perps: priced, feeWait: needed && tier.data === null ? { detail: tier.failure?.message || null } : null };
}

/** A position's fee basis from the account's fills and the market it is on (J-derivatives-32). */
function basisIn(p: VenuePosition, fills: readonly VenueFill[], perps: readonly VenueMarket[], status: VenueUp) {
  return feeBasis(
    p,
    fills,
    perps.find((m) => m.symbol === p.symbol),
    status,
  );
}

type AccountRowBase = Omit<VenueRiskRowProps, 'positions' | 'orders' | 'netAt' | 'whyUnknown'>;

/**
 * The risk strip with the account's positions and orders read here, every stop and target in dollars
 * after the venue's fee and ours, from the venue's own figures (J-derivatives-32).
 */
function AccountRow(base: AccountRowBase) {
  const now = nowOf(useVenueAccount(base.owner, { positions: true }));
  const basisOf = (p: VenuePosition) => basisIn(p, now.fills, base.perps, base.status);
  return (
    <VenueRiskRow
      {...base}
      positions={now.positionsAnswered ? now.positions : null}
      orders={now.orders}
      netAt={(p, price) => netAt(p, price, basisOf(p))}
      whyUnknown={(p) => {
        const basis = basisOf(p);
        return basis.ok ? null : basis.missing;
      }}
    />
  );
}

/** The market the address asked for is not listed: the notice, with a key to a position still held on it, read here. */
function UnlistedNotice({ owner, unlisted, shown }: { owner: string | null; unlisted: string; shown: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const { positions } = useVenueAccount(owner, { positions: true });
  const held = (positions.data?.value ?? NONE).find((p) => p.symbol === unlisted && parseAmount(p.size) !== 0n);
  const toPosition = () => {
    const row = held
      ? document.querySelector<HTMLElement>(`[data-testid="venue-positions"] tr[data-symbol="${CSS.escape(held.symbol)}"]`)
      : null;
    if (!row) return;
    holdInView(row);
    (row.querySelector<HTMLElement>('button:not([disabled])') ?? row).focus({ preventScroll: true });
  };
  return (
    <p className="lt-note lt-note-bad" role="alert" data-testid="venue-market-unlisted" data-symbol={unlisted}>
      {t('Market not listed', { gone: unlisted, shown })}{' '}
      {held ? (
        <Button tone="quiet" size="sm" data-testid="venue-market-unlisted-position" onClick={toPosition}>
          {t('Go to unlisted position', { symbol: held.symbol })}
        </Button>
      ) : null}
    </p>
  );
}

/** The order ticket, with the account's record read here. */
function TicketRead(props: Omit<React.ComponentProps<typeof Ticket>, 'account'>) {
  return <Ticket {...props} account={useVenueAccount(props.owner, { positions: true })} />;
}

/** The positions, orders and history tabs, with the account's record read here. */
function BlotterRead(props: Omit<React.ComponentProps<typeof Blotter>, 'account'>) {
  return <Blotter {...props} account={useVenueAccount(props.owner, { positions: true })} />;
}

/** The wallet's last orders, with its fills read here. */
function RecentOrdersRead(props: Omit<React.ComponentProps<typeof RecentOrders>, 'fills'>) {
  const account = useVenueAccount(props.owner, { positions: true });
  return <RecentOrders {...props} fills={account.fills.data?.value ?? null} />;
}

/** The balances under the ticket and the collateral they hold, with a balances read's refusal. */
function TicketBalances({ owner, market, status, hidden }: { owner: string; market: VenueMarket; status: VenueUp; hidden: boolean }) {
  const { balances } = useVenueAccount(owner, { positions: true });
  return (
    <>
      <ReadProblem failure={balances.failure} venueName={status.venue.displayName} />
      <BalancesPanel balances={balances.data} test={status.test} hidden={hidden} />
      <VenueCollateral market={market} venueName={status.venue.displayName} balances={balances.data} test={status.test} />
    </>
  );
}

/** Tells the desk's sounds of each new fills list the account's record reads; draws nothing. */
function FillSounds({ owner, events }: { owner: string; events: DeskEvents }) {
  const { fills } = useVenueAccount(owner, { positions: true });
  useWhenSet(fills.data?.value ?? null, (list) => events.fills(owner, list));
  return null;
}

/**
 * The beta's closing question, once the trading wallet has closed a trade on the venue: a fill that closed or reduced a
 * position, the one kind the venue reports a realised P&L for (an opening fill's is null). Reading and answering it signs
 * nothing, so it is asked whichever network the wallet is on: with no wallet on the venue's network, the trading
 * wallet's own read-only reads decide.
 */
function BetaMoveWhenClosed({ account }: { account: Pick<VenueAccount, 'fills'> }) {
  const closed = (account.fills.data?.value ?? []).some((fill) => fill.realisedPnl !== null);
  return closed ? <BetaMoveQuestion /> : null;
}

function BetaMoveFromReads({ owner }: { owner: string | null }) {
  const trading = useTradingAddress();
  const account = useVenueAccount(owner ?? trading, { positions: true });
  return <BetaMoveWhenClosed account={account} />;
}

/** The venues strip, with the leverage the person set on the primary venue for "set here" on the others (J-derivatives-28). */
function PrimaryLeverageRoutes({ symbol, owner, side, run }: { symbol: string; owner: string; side: 'buy' | 'sell'; run: RunAction }) {
  const venue = useVenueApi();
  const lev = useVenueRead((signal) => venue.leverage(owner, symbol, signal), `lev:${owner}:${symbol}`, VENUE_POLL_MS);
  return <VenueRoutes symbol={symbol} owner={owner} side={side} run={run} leverage={lev.data?.value ?? null} />;
}

/**
 * The margin account a market's deployer keeps for it, apart from the main account (J-derivatives-27 #7): its name,
 * collateral asset and margin mode as the deployer set them, the person's balance in it as the venue reports it, and a
 * move in or out that the person's own wallet signs on the main account. Nothing moves without that signature.
 */
function MarketMarginStep({ market, owner, run, test }: { market: VenueMarket; owner: string; run: RunAction; test: boolean }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const read = useVenueRead((signal) => venue.marketMargin(owner, market.symbol, signal), `mm:${owner}:${market.symbol}`, VENUE_POLL_MS);
  const rule = market.marginAccount?.known ? market.marginAccount.value : null;
  const [amount, setAmount] = useState('');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const draft = useRef(draftId());
  if (!rule) return null;

  async function move(direction: 'into_market' | 'out_of_market') {
    setProblem(null);
    let value: string;
    try {
      value = canonicalDecimal(amount);
      if (parseAmount(value) <= 0n) throw new Error('not above zero');
    } catch {
      return setProblem(t('Market margin amount invalid'));
    }
    const answer = await run({
      kind: 'market_margin_transfer',
      symbol: market.symbol,
      direction,
      asset: rule!.collateralAsset,
      amount: value,
      moveKey: keys.marketMargin(owner, market.symbol, direction, draft.current),
    });
    setResult(answer);
    if (!keepsDraft(answer)) draft.current = draftId();
    read.reload();
  }

  const held = read.data?.value ?? null;
  return (
    <section className="lt-panel" aria-label={t('Market margin')} data-testid="venue-market-margin">
      <h2 className="lt-panel-title">
        {t('Market margin')} <TestMark test={test} />
      </h2>
      <p data-testid="venue-market-margin-note">{t('Market margin note', { name: rule.name, symbol: market.symbol })}</p>
      <ReadProblem failure={read.failure} venueName={rule.name} />
      <dl className="lt-kv">
        <div>
          <dt>{t('Market margin name')}</dt>
          <dd data-testid="venue-market-margin-name">{rule.name}</dd>
        </div>
        <div>
          <dt>{t('Market margin collateral')}</dt>
          <dd data-testid="venue-market-margin-collateral">{rule.collateralAsset}</dd>
        </div>
        <div>
          <dt>{t('Market margin mode')}</dt>
          <dd data-testid="venue-market-margin-mode" data-mode={rule.marginMode}>
            {t(`mode_${rule.marginMode}`)}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin free')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-free">
            {held ? held.free : ''}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin used')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-used">
            {held ? held.locked : ''}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin total')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-total">
            {held ? held.total : ''}
          </dd>
        </div>
      </dl>
      <AsOfLine of={read.data} />
      <label className="lt-field">
        <span>{t('Market margin amount', { asset: rule.collateralAsset })}</span>
        <input
          inputMode="decimal"
          aria-label={t('Market margin amount', { asset: rule.collateralAsset })}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <Button tone="secondary" onClick={() => void move('into_market')}>
        {t('Market margin in')}
      </Button>
      <Button tone="secondary" onClick={() => void move('out_of_market')}>
        {t('Market margin out')}
      </Button>
      {problem ? (
        <p className="lt-callout lt-callout-bad" role="alert">
          {problem}
        </p>
      ) : null}
      <OutcomeLine result={result} owner={owner} />
    </section>
  );
}

/** The margin step: the modes the venue offers for this contract, the others listed as not offered, and a signed leverage setting. */
function MarginStep({
  market,
  owner,
  run,
  test,
  disabled,
}: {
  market: VenueMarket;
  owner: string;
  run: RunAction;
  test: boolean;
  disabled: boolean;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const current = useVenueRead((signal) => venue.leverage(owner, market.symbol, signal), `lev:${owner}:${market.symbol}`, VENUE_POLL_MS);
  const [mode, setMode] = useState<VenueMarginMode>(market.marginModes[0] ?? 'isolated');
  const [times, setTimes] = useState('10');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const draft = useRef(draftId());

  const cap = market.maxLeverageBps;
  const typed = Number(times);
  const typedBps = Number.isInteger(typed) && typed >= 1 ? leverageBpsOf(typed) : null;

  async function sign() {
    setProblem(null);
    setResult(null);
    if (typedBps === null) return setProblem(t('Leverage whole'));
    const bps = typedBps;
    // Above the cap the venue publishes for this market: refused here, naming the cap, before a session, the wallet or
    // the venue is asked. The venue's prepare still refuses it on its face if the cap moved since it was read.
    if (cap !== null && bps > cap)
      return setProblem(
        t('Leverage above cap', { times: String(leverageTimes(bps)), cap: String(leverageTimes(cap)), symbol: market.symbol }),
      );
    const answer = await run(
      { kind: 'update_leverage', symbol: market.symbol, leverageBps: bps, marginMode: mode },
      { actionKey: keys.leverage(owner, market.symbol, mode, bps, draft.current) },
    );
    setResult(answer);
    if (!keepsDraft(answer)) draft.current = draftId();
    current.reload();
  }

  const set = current.data?.value ?? null;
  return (
    <section className="lt-panel" aria-label={t('Margin step')} data-testid="venue-margin">
      <h2 className="lt-panel-title">
        {t('Margin step')} <TestMark test={test} />
      </h2>
      <div role="radiogroup" aria-label={t('Margin mode')}>
        {MODES.map((m) => {
          const offered = market.marginModes.includes(m);
          return (
            <label key={m} className="lt-field" data-mode={m} data-offered={offered ? 'true' : 'false'}>
              <input
                type="radio"
                name={`mode-${market.symbol}`}
                value={m}
                checked={mode === m}
                disabled={!offered}
                onChange={() => setMode(m)}
              />
              <span>
                {t(`mode_${m}`)}
                {offered ? '' : ` · ${v('Not offered')}`}
              </span>
            </label>
          );
        })}
      </div>
      <p data-testid="venue-leverage-current">
        {set
          ? t('Leverage set', { times: String(leverageTimes(set.leverageBps)), mode: t(`mode_${set.marginMode}`) })
          : current.data
            ? t('Leverage not set')
            : ''}
      </p>
      <label className="lt-field">
        <span>{t('Leverage x')}</span>
        <input inputMode="numeric" aria-label={t('Leverage x')} value={times} onChange={(e) => setTimes(e.target.value)} />
      </label>
      <p className="lt-hint" data-line="cap" data-testid="venue-leverage-cap">
        {cap === null
          ? t('Leverage cap none', { symbol: market.symbol })
          : t('Leverage cap', { times: String(leverageTimes(cap)), symbol: market.symbol })}
      </p>
      {typedBps !== null && (cap === null || typedBps <= cap) ? (
        <MarginDifference owner={owner} symbol={market.symbol} leverageBps={typedBps} mode={mode} />
      ) : null}
      <Button tone="secondary" disabled={disabled} onClick={() => void sign()}>
        {t('Sign leverage')}
      </Button>
      {problem ? (
        <p className="lt-callout lt-callout-bad" role="alert">
          {problem}
        </p>
      ) : null}
      <OutcomeLine result={result} owner={owner} />
    </section>
  );
}

/**
 * What signing this leverage would do to the open position's margin on this market, by the venue's own rule, stated
 * before anything is signed (J-derivatives-05 #4). With no open position no margin moves, and nothing is shown; a venue
 * that states no difference says so.
 */
function MarginDifference({
  owner,
  symbol,
  leverageBps,
  mode,
}: {
  owner: string;
  symbol: string;
  leverageBps: number;
  mode: VenueMarginMode;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const read = useVenueRead(
    (signal) => venue.leverageChange(owner, { symbol, leverageBps, marginMode: mode }, signal),
    `levchg:${owner}:${symbol}:${mode}:${leverageBps}`,
    VENUE_POLL_MS,
  );
  if (read.failure)
    return read.failure.code === 'trade.venue.not_offered' ? (
      <p className="lt-hint" data-testid="venue-leverage-difference" data-line="no-difference">
        {t('Leverage no difference', { symbol })}
      </p>
    ) : null;
  const change = read.data?.value;
  if (!change || /^0(\.0*)?$/.test(change.positionSize)) return null;
  const diff = change.difference;
  return (
    <div data-testid="venue-leverage-difference">
      <dl>
        <dt>{t('Leverage margin now')}</dt>
        <dd className="lt-num" data-line="margin-now">
          {change.marginNow}
        </dd>
        <dt>{t('Leverage margin after', { times: String(leverageTimes(change.leverageBps)) })}</dt>
        <dd className="lt-num" data-line="margin-after">
          {change.marginAfter}
        </dd>
      </dl>
      <p data-line="difference" data-difference={diff}>
        {/^0(\.0*)?$/.test(diff)
          ? t('Leverage margin same')
          : diff.startsWith('-')
            ? t('Leverage margin released', { amount: diff.slice(1) })
            : t('Leverage margin posted', { amount: diff })}
      </p>
    </div>
  );
}

/** A position line in the chart's words: "Long 0.25 · +285.00", "Stop −260.00", "Target +890.00", "Liquidation, est.". */
