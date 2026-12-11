import type { Sql } from 'postgres';
import { formatAmount, parseAmount, type Amount, type LedgerTx } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { MarketLedger } from '../ledger-client.js';
import { MarketError } from '../vendor-service.js';
import { marketPost, postWithReceipt, requireMatchingReceipt } from './ledger-receipt.js';
import { toPurchase, type PurchaseRecord, type PurchaseRow } from './purchase-record.js';

export const MARKET_REFUND_WINDOW_UNSET = 'market.refund_window_unset' as const;
export const MARKET_RELEASE_SWEEP_UNSET = 'market.release_sweep_unset' as const;
export const MARKET_HELD_POT_SHORT = 'market.held_pot_short' as const;
export const MARKET_PURCHASE_ALREADY_HELD = 'market.purchase_already_held' as const;
export const MARKET_REFUND_NOT_HELD = 'market.refund_not_held' as const;
export const MARKET_REFUND_FORBIDDEN = 'market.refund_forbidden' as const;
export const MARKET_PURCHASE_NOT_FOUND = 'market.purchase_not_found' as const;
export const MARKET_REFUND_POLICY_UNSET = 'owner.decision' as const;

export type RefundPolicy = 'seller_full';

export interface PurchaseHoldConfig {
  on: boolean;
  refundWindowSeconds: number | null;
  releaseSweepSeconds: number | null;
  refundPolicy?: RefundPolicy | null;
}

export interface HeldPurchaseDeps {
  sql: Sql;
  ledger: MarketLedger;
  now: () => Date;
  refundPolicy: () => RefundPolicy | null;
  afterRelease: (purchase: PurchaseRecord, price: Amount) => Promise<void>;
  onSweepError?: (purchaseId: string, err: unknown) => void;
}

export interface ReleaseSweepResult {
  released: number;
  refunded: number;
  failed: number;
}

export function claimFlow(config: PurchaseHoldConfig | undefined): { flow: 'pay' | 'hold'; refundWindowSeconds: number | null } {
  if (!config?.on) return { flow: 'pay', refundWindowSeconds: null };
  const seconds = config.refundWindowSeconds;
  if (seconds == null || !Number.isInteger(seconds) || seconds <= 0) {
    throw new MarketError(
      'The refund window is not set — a held purchase cannot start until the owner sets it',
      MARKET_REFUND_WINDOW_UNSET,
    );
  }
  const sweep = config.releaseSweepSeconds;
  if (sweep == null || !Number.isInteger(sweep) || sweep <= 0) {
    throw new MarketError(
      'The release sweep is not set — a held purchase would never be released, so none can start until the owner sets it',
      MARKET_RELEASE_SWEEP_UNSET,
    );
  }
  return { flow: 'hold', refundWindowSeconds: seconds };
}

function positive(price: string): Amount {
  const amount = parseAmount(price);
  if (amount <= 0n) throw new MarketError('Purchase price must be positive', 'market.listing_invalid_price');
  return amount;
}

const potShort = { insufficient: () => new MarketError('The held pot is short of this purchase', MARKET_HELD_POT_SHORT) };

const heldInput = (p: PurchaseRecord) => ({
  purchaseId: p.id,
  listingId: p.listingId,
  buyerId: p.buyerId,
  assetId: p.assetId,
  amount: formatAmount(positive(p.price)),
});

const holdCall = (p: PurchaseRecord): PostRecipeCall => ({ recipe: 'marketPurchaseHold', input: heldInput(p) });

export class HeldPurchases {
  constructor(private readonly deps: HeldPurchaseDeps) {}

  private async load(purchaseId: string): Promise<PurchaseRecord | null> {
    const [row] = await this.deps.sql<PurchaseRow[]>`SELECT * FROM market.purchases WHERE id = ${purchaseId}`;
    return row ? toPurchase(row) : null;
  }

  async hold(claimed: PurchaseRecord): Promise<PurchaseRecord> {
    if (claimed.flow !== 'hold' || claimed.refundWindowSeconds == null) {
      throw new MarketError('This purchase is not a held purchase', 'market.purchase_conflict');
    }
    const tx = await postWithReceipt(this.deps.ledger, holdCall(claimed));
    return this.markHeld(claimed, tx.id);
  }

  async resumePostedHold(pending: PurchaseRecord): Promise<PurchaseRecord | null> {
    if (pending.status !== 'pending' || pending.flow !== 'hold' || pending.refundWindowSeconds == null) return null;
    const request = marketPost(holdCall(pending));
    let tx: LedgerTx | null;
    try {
      tx = await this.deps.ledger.getTxByKey(request.idempotencyKey);
    } catch {
      return null;
    }
    if (!tx) return null;
    await requireMatchingReceipt(this.deps.ledger, tx, request);
    return this.markHeld(pending, tx.id);
  }

  private async markHeld(claimed: PurchaseRecord, txId: string): Promise<PurchaseRecord> {
    if (claimed.refundWindowSeconds == null) {
      throw new MarketError('This purchase is not a held purchase', 'market.purchase_conflict');
    }
    const holdPostedAt = this.deps.now();
    const endsAt = new Date(holdPostedAt.getTime() + claimed.refundWindowSeconds * 1000);
    const [row] = await this.deps.sql<PurchaseRow[]>`
      UPDATE market.purchases
         SET status = 'held',
             ledger_tx_id = ${txId},
             hold_posted_at = ${holdPostedAt.toISOString()}::timestamptz,
             refund_window_ends_at = ${endsAt.toISOString()}::timestamptz
       WHERE id = ${claimed.id}
         AND status = 'pending'
         AND flow = 'hold'
      RETURNING *
    `;
    if (row) return toPurchase(row);
    const reload = await this.load(claimed.id);
    if (reload && reload.status !== 'pending' && reload.status !== 'rejected') return reload;
    if (reload?.status === 'rejected') {
      throw new MarketError(reload.rejectionCode ?? 'Purchase previously rejected', 'market.purchase_conflict');
    }
    throw new MarketError('Purchase hold returned no row', 'market.purchase_not_written');
  }

  async requestRefund(input: { buyerId: string; purchaseId: string }): Promise<PurchaseRecord> {
    const purchase = await this.load(input.purchaseId);
    if (!purchase || purchase.buyerId !== input.buyerId) {
      throw new MarketError('No purchase of yours has that id', MARKET_PURCHASE_NOT_FOUND);
    }
    this.requirePolicy();
    const nowIso = this.deps.now().toISOString();
    const [row] = await this.deps.sql<PurchaseRow[]>`
      UPDATE market.purchases
         SET refund_requested_at = COALESCE(refund_requested_at, ${nowIso}::timestamptz)
       WHERE id = ${purchase.id}
         AND status = 'held'
         AND outcome IS NULL
         AND refund_window_ends_at > ${nowIso}::timestamptz
      RETURNING *
    `;
    if (row) return toPurchase(row);
    throw new MarketError('Only a held purchase inside its refund window can be refunded', MARKET_REFUND_NOT_HELD);
  }

  async refund(input: { sellerUserId: string; purchaseId: string }): Promise<PurchaseRecord> {
    const purchase = await this.load(input.purchaseId);
    if (!purchase) throw new MarketError('No purchase has that id', MARKET_PURCHASE_NOT_FOUND);
    if (purchase.vendorUserId !== input.sellerUserId) {
      throw new MarketError('Only the seller of this purchase can refund it', MARKET_REFUND_FORBIDDEN);
    }
    if (purchase.status === 'refunded') return purchase;
    if (purchase.outcome !== 'refund') this.requirePolicy();
    const nowIso = this.deps.now().toISOString();
    const [claimed] = await this.deps.sql<PurchaseRow[]>`
      UPDATE market.purchases
         SET outcome = 'refund'
       WHERE id = ${purchase.id}
         AND status = 'held'
         AND outcome IS NULL
         AND refund_window_ends_at > ${nowIso}::timestamptz
      RETURNING *
    `;
    const current = claimed ? toPurchase(claimed) : await this.load(purchase.id);
    if (!current || current.status !== 'held' || current.outcome !== 'refund') {
      if (current?.status === 'refunded') return current;
      throw new MarketError('Only a held purchase inside its refund window can be refunded', MARKET_REFUND_NOT_HELD);
    }
    return this.finishRefund(current);
  }

  private requirePolicy(): void {
    if (this.deps.refundPolicy() === null) {
      throw new MarketError(
        'The refund policy is not set — no refund can be asked for or made until the owner decides it',
        MARKET_REFUND_POLICY_UNSET,
      );
    }
  }

  private async finishRefund(purchase: PurchaseRecord): Promise<PurchaseRecord> {
    const tx = await postWithReceipt(
      this.deps.ledger,
      { recipe: 'marketPurchaseRefund', input: { ...heldInput(purchase), refundNo: 1 } },
      potShort,
    );
    const [row] = await this.deps.sql<PurchaseRow[]>`
      UPDATE market.purchases
         SET status = 'refunded',
             outcome_tx_id = ${tx.id},
             outcome_at = ${this.deps.now().toISOString()}::timestamptz
       WHERE id = ${purchase.id}
         AND status = 'held'
         AND outcome = 'refund'
      RETURNING *
    `;
    if (row) return toPurchase(row);
    const reload = await this.load(purchase.id);
    if (reload?.status === 'refunded') return reload;
    throw new MarketError('Refund returned no row', 'market.purchase_not_written');
  }

  private async finishRelease(purchase: PurchaseRecord): Promise<PurchaseRecord> {
    const price = positive(purchase.price);
    const tx = await postWithReceipt(
      this.deps.ledger,
      {
        recipe: 'marketPurchaseRelease',
        input: {
          ...heldInput(purchase),
          heldAmount: formatAmount(price),
          refundedAmount: '0',
          vendorUserId: purchase.vendorUserId,
          commissionBps: purchase.commissionBps,
        },
      },
      potShort,
    );
    await this.deps.afterRelease({ ...purchase, outcomeTxId: tx.id }, price);
    const atIso = this.deps.now().toISOString();
    const [row] = await this.deps.sql<PurchaseRow[]>`
      UPDATE market.purchases
         SET status = 'released',
             outcome_tx_id = ${tx.id},
             outcome_at = ${atIso}::timestamptz,
             settled_at = ${atIso}::timestamptz
       WHERE id = ${purchase.id}
         AND status = 'held'
         AND outcome = 'release'
      RETURNING *
    `;
    if (row) return toPurchase(row);
    const reload = await this.load(purchase.id);
    if (reload?.status === 'released') return reload;
    throw new MarketError('Release returned no row', 'market.purchase_not_written');
  }

  async sweep(limit = 100): Promise<ReleaseSweepResult> {
    const nowIso = this.deps.now().toISOString();
    await this.deps.sql`
      UPDATE market.purchases
         SET outcome = 'release'
       WHERE id IN (
         SELECT id FROM market.purchases
          WHERE status = 'held'
            AND outcome IS NULL
            AND refund_window_ends_at <= ${nowIso}::timestamptz
          ORDER BY refund_window_ends_at ASC, id ASC
          LIMIT ${limit}
       )
         AND status = 'held'
         AND outcome IS NULL
         AND refund_window_ends_at <= ${nowIso}::timestamptz
    `;
    const rows = await this.deps.sql<PurchaseRow[]>`
      SELECT * FROM market.purchases
       WHERE status = 'held'
         AND outcome IS NOT NULL
       ORDER BY random()
       LIMIT ${limit}
    `;
    const result: ReleaseSweepResult = { released: 0, refunded: 0, failed: 0 };
    for (const row of rows) {
      const purchase = toPurchase(row);
      try {
        if (purchase.outcome === 'release') {
          await this.finishRelease(purchase);
          result.released += 1;
        } else {
          await this.finishRefund(purchase);
          result.refunded += 1;
        }
      } catch (err) {
        result.failed += 1;
        this.deps.onSweepError?.(purchase.id, err);
      }
    }
    return result;
  }

  async refundRequests(sellerUserId: string, limit: number): Promise<PurchaseRecord[]> {
    const rows = await this.deps.sql<PurchaseRow[]>`
      SELECT * FROM market.purchases
       WHERE vendor_user_id = ${sellerUserId}
         AND status = 'held'
         AND refund_requested_at IS NOT NULL
       ORDER BY refund_requested_at ASC, id ASC
       LIMIT ${limit}
    `;
    return rows.map(toPurchase);
  }
}
