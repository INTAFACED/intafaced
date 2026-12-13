import { decimalPriceFromDriver } from './commerce-price.js';

export type PurchaseStatus = 'pending' | 'settled' | 'rejected' | 'held' | 'released' | 'refunded';
export type PurchaseFlow = 'pay' | 'hold';
export type PurchaseOutcome = 'release' | 'refund';

export const PAID_STATUSES = ['settled', 'held', 'released'] as const;

export interface PurchaseRecord {
  id: string;
  listingId: string;
  buyerId: string;
  vendorId: string;
  vendorUserId: string;
  assetId: string;
  price: string;
  commissionBps: number;
  status: PurchaseStatus;
  ledgerTxId: string | null;
  rejectionCode: string | null;
  createdAt: string;
  settledAt: string | null;
  accessUntil: string | null;
  periodSeconds: number | null;
  flow: PurchaseFlow;
  refundWindowSeconds: number | null;
  holdPostedAt: string | null;
  refundWindowEndsAt: string | null;
  refundRequestedAt: string | null;
  outcome: PurchaseOutcome | null;
  outcomeTxId: string | null;
  outcomeAt: string | null;
}

export interface PurchaseRow {
  id: string;
  listing_id: string;
  buyer_id: string;
  vendor_id: string;
  vendor_user_id: string;
  asset_id: string;
  price: unknown;
  commission_bps: number;
  status: PurchaseStatus;
  ledger_tx_id: string | null;
  rejection_code: string | null;
  created_at: Date;
  settled_at: Date | null;
  access_until: Date | null;
  period_seconds: number | string | null;
  flow: PurchaseFlow;
  refund_window_seconds: number | string | null;
  hold_posted_at: Date | null;
  refund_window_ends_at: Date | null;
  refund_requested_at: Date | null;
  outcome: PurchaseOutcome | null;
  outcome_tx_id: string | null;
  outcome_at: Date | null;
}

const whole = (value: number | string | null): number | null => (value == null || value === '' ? null : Number(value));
const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

export function toPurchase(row: PurchaseRow): PurchaseRecord {
  return {
    id: row.id,
    listingId: row.listing_id,
    buyerId: row.buyer_id,
    vendorId: row.vendor_id,
    vendorUserId: row.vendor_user_id,
    assetId: row.asset_id,
    price: decimalPriceFromDriver(row.price),
    commissionBps: row.commission_bps,
    status: row.status,
    ledgerTxId: row.ledger_tx_id,
    rejectionCode: row.rejection_code,
    createdAt: row.created_at.toISOString(),
    settledAt: iso(row.settled_at),
    accessUntil: iso(row.access_until),
    periodSeconds: whole(row.period_seconds),
    flow: row.flow,
    refundWindowSeconds: whole(row.refund_window_seconds),
    holdPostedAt: iso(row.hold_posted_at),
    refundWindowEndsAt: iso(row.refund_window_ends_at),
    refundRequestedAt: iso(row.refund_requested_at),
    outcome: row.outcome,
    outcomeTxId: row.outcome_tx_id,
    outcomeAt: iso(row.outcome_at),
  };
}
