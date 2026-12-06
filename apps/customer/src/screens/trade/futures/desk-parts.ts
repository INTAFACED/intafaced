import type { RefObject } from 'react';
import type { VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import type { ChartOrderLine } from '../chart/PriceChart';
import type { ChartOrderHost } from '../../charts/chart-host';
import type { TicketFill } from './VenueTicket';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';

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
  /** The side the ticket is on now, for a price handed to it with no side of its own (the book's last price). */
  ticketSide?: 'buy' | 'sell';
  /**
   * The time in force a limit on `shown` starts on, as Shift+B there would send it: the ticket's chosen one on its own
   * market, else the saved default. The book's Long limit key shows the best bid under Post only, else the best ask.
   */
  limitTif: VenueTimeInForce;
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
