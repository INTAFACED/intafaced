import type { RefObject } from 'react';
import type { MenuItemSpec } from '@intafaced/ui/lit';
import type { VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { ChartOrderLine } from '../chart/PriceChart';
import type { ChartOrderHost } from '../../../charts';
import type { TicketFill } from './VenueTicket';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';

export interface DeskParts {
  kind: 'perpetual' | 'spot';
  status: VenueUp;
  market: VenueMarket;
  perps: readonly VenueMarket[];
  choose: (symbol: string) => void;
  header: React.ReactNode;
  ticker?: React.ReactNode;
  strip?: (at: { layer: RefObject<HTMLElement | null>; choose: (symbol: string) => void }) => React.ReactNode;
  alerts: React.ReactNode;
  listing: VenueMarket[];
  owner: string | null;
  totals: React.ReactNode;
  account?: (figures: React.ReactNode) => React.ReactNode;
  spotChart?: SpotChart;
  layersFor: (shown: VenueMarket, now: AccountNow) => ChartLayers;
  toTicketOn: (shown: VenueMarket) => ChartLayers['toTicket'];
  reviewTicket?: () => void;
  ticket: React.ReactNode;
  nextStep: React.ReactNode;
  openTicket: RefObject<(() => void) | null>;
  keys: DeskKeys;
  blotter: React.ReactNode;
  orders: React.ReactNode;
  recentOrders: React.ReactNode;
  specs: React.ReactNode;
  question: React.ReactNode;
}

export interface ChartLayers {
  orders: ((host: ChartOrderHost | null) => React.ReactNode) | undefined;
  lines: readonly ChartOrderLine[];
  orderLines: readonly ChartOrderLine[];
  exits?: readonly ChartOrderLine[];
  owner: string | null;
  position: VenuePosition | null;
  positionUnread: boolean;
  lastKnown?: boolean;
  openOrders: number;
  toTicket: (side: 'buy' | 'sell', fill?: TicketFill) => boolean | void;
  ticketSide?: 'buy' | 'sell';
  limitTif: VenueTimeInForce;
  flatten?: { hold: () => void; letGo: () => void };
}

export interface SpotChart {
  tools?: React.ReactNode;
  items?: readonly MenuItemSpec[];
  below?: React.ReactNode;
  domOpen?: boolean;
  onPickPrice?: (price: string) => void;
}

export interface AccountNow {
  positions: VenuePosition[];
  positionsAnswered: boolean;
  orders: VenueOrder[];
  ordersRead: 'answered' | 'waiting' | 'failed';
  fills: VenueFill[];
  quiet: boolean;
}

export interface DeskKeys {
  trade: (side: 'buy' | 'sell', type: 'market' | 'limit', on?: VenueMarket) => void;
  focusSize: () => void;
  sizeKey: (at: number) => void;
  holdFlatten: (only?: string) => void;
  letGoFlatten: () => void;
  closePosition: (only?: string) => void;
  cancelOrders: (only?: string) => void;
}

export type DeskFrame = (parts: DeskParts) => React.ReactNode;
