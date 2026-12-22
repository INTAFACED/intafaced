import { createContext, useContext, type ReactNode } from 'react';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import type { Decimal } from '../data/types';
import type { TicketView } from './trace';

export type AccountHolding = {
  asset: string;
  amount: Decimal | null;
  usdValue: Decimal | null;
  usdChange24h: Decimal | null;
  priceUsd: Decimal | null;
  changeRatio: Decimal | null;
};

export type MarketAccount = {
  state: 'guest' | 'reading' | 'new' | 'known';
  hidden: boolean;
  complete: boolean;
  holdings: readonly AccountHolding[];
  positions: readonly VenuePosition[] | null;
  totalUsd: Decimal | null;
  change24hUsd: Decimal | null;
  unpriced: readonly string[];
  scope: string;
  connect: ReactNode;
  ticket: ((asset: string, view: TicketView, fallback: ReactNode) => ReactNode) | null;
};

export const GUEST_ACCOUNT: MarketAccount = {
  state: 'guest',
  hidden: true,
  complete: false,
  holdings: [],
  positions: null,
  totalUsd: null,
  change24hUsd: null,
  unpriced: [],
  scope: 'guest',
  connect: null,
  ticket: null,
};

export const MarketAccountContext = createContext<MarketAccount | null>(null);

export const useMarketAccount = (): MarketAccount => useContext(MarketAccountContext) ?? GUEST_ACCOUNT;
