import type { Amount } from '@intafaced/ledger-client/money';

export interface VenueBalance {
  readonly venueId: string;
  readonly asset: string;
  readonly free: Amount;
  readonly used: Amount;
  readonly total: Amount;
  readonly observedAt: Date;
}

export interface VenuePosition {
  readonly venueId: string;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly markPrice: Amount | null;
  readonly unrealisedPnl: Amount | null;
  readonly leverageBps: number | null;
  readonly liquidationPrice: Amount | null;
  readonly observedAt: Date;
}

export type VenueOrderStatus =
  'pending' | 'open' | 'partially_filled' | 'filled' | 'canceled' | 'rejected' | 'expired';

export const VENUE_ORDER_FINAL = {
  pending: false,
  open: false,
  partially_filled: false,
  filled: true,
  canceled: true,
  rejected: true,
  expired: true,
} as const satisfies Record<VenueOrderStatus, boolean>;

export function isVenueOrderStatus(status: string): status is VenueOrderStatus {
  return Object.hasOwn(VENUE_ORDER_FINAL, status);
}

export type VenueOrderType = 'limit' | 'market';

export interface VenueOrder {
  readonly venueId: string;
  readonly venueOrderId: string | null;
  readonly clientOrderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: VenueOrderType;
  readonly price: Amount | null;
  readonly amount: Amount;
  readonly filled: Amount;
  readonly remaining: Amount;
  readonly averagePrice: Amount | null;
  readonly status: VenueOrderStatus;
  readonly feePaid: Amount | null;
  readonly feeAsset: string | null;
  readonly createdAt: Date;
  readonly observedAt: Date;
}

export interface TransferRail {
  readonly fromVenueId: string;
  readonly toVenueId: string;
  readonly asset: string;
  readonly network: string;
  readonly minAmount: Amount;
  readonly fee: Amount;
  readonly estimatedSeconds: number;
  readonly enabled: boolean;
  readonly observedAt: Date;
}
