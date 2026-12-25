import type { ApiClient } from '../shared/api';
import type { VerificationGap } from '../shared/verification-gap';
import type { Poller } from './poll';

export type Decimal = string;

/** What a reader needs: who asks, through what, and the one that reads for everybody. */
export interface DataEnv {
  poller: Poller;
  api: ApiClient;
  userId: string | null;
  now?: () => number;
}

export interface Refused {
  code: string;
  gap?: VerificationGap;
}

export type Loadable<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T; asOf: number }
  | { status: 'empty' }
  | ({ status: 'refused' } & Refused)
  | { status: 'error'; retry: () => void };

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface MarketRow {
  symbol: string;
  base: string;
  quote: string;
  orderable: boolean;
  tickSize: Decimal;
  lotSize: Decimal;
  priceSignificantFigures?: number | null;
  minAmount: Decimal | null;
  listedAt: string | null;
  listing?: ListingState;
  delistsAt?: string | null;
  assetClass?: 'crypto' | 'equity' | null;
  venue?: true;
  limitOnly?: true;
}

export type ListingState = 'open' | 'upcoming' | 'delisting' | 'delisted' | 'halted';

export interface TickerRow {
  symbol: string;
  last: Decimal | null;
  lastAt?: string | null;
  /** The price the venue values positions at. Alerts and waiting orders are judged on it, not on the last trade. */
  mark?: Decimal | null;
  bid: Decimal | null;
  ask: Decimal | null;
  open24h: Decimal | null;
  high24h: Decimal | null;
  low24h: Decimal | null;
  change24h: Decimal | null;
  changePct24h: Decimal | null;
  baseVolume24h: Decimal | null;
  quoteVolume24h: Decimal | null;
  /** A US stock's last New York close and this market's price then, null while it isn't known. The trade desk counts the change from it. */
  sinceClose?: { at: string; price: Decimal | null };
  /** How far the price stands from the venue's own reference, as a ratio, when that is more than 1%. */
  offReference?: Decimal | null;
  windowStart: number | null;
  source: 'server' | 'derived';
}

export interface Candle {
  t: number;
  o: Decimal;
  h: Decimal;
  l: Decimal;
  c: Decimal;
  v: Decimal;
  filled: boolean;
}

export interface Holding {
  asset: string;
  class: 'cash' | 'crypto';
  total: Decimal;
  available: Decimal;
  inOrders: Decimal;
  usdValue: Decimal | null;
  usdChange24h: Decimal | null;
  share: Decimal | null;
  priceSymbol: string | null;
  priceUsd?: Decimal | null;
}

export interface PortfolioSummary {
  totalUsd: Decimal | null;
  change24hUsd: Decimal | null;
  change24hPct: Decimal | null;
  cashUsd: Decimal | null;
  cryptoUsd: Decimal | null;
  holdings: Holding[];
  unpriced: string[];
  source: 'server' | 'derived';
  asOf: number;
  windowStart?: number | null;
}

export interface Movers {
  gainers: TickerRow[];
  losers: TickerRow[];
}

export interface RefusalCopy {
  title: string;
  body: string;
  action?: { label: string; href: string };
  reference?: string;
}
