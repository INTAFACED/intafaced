import type { Amount } from '@intafaced/ledger-client/money';

export type VenueOrderStatus = 'pending' | 'open' | 'partially_filled' | 'filled' | 'canceled' | 'rejected' | 'expired';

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
