import type { ListingReviewState } from '@intafaced/contracts/market-procedures';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import { formatAmount, MoneyError, parseAmount, sub, type Amount, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import { decimalPriceFromDriver, purchasePriceTermsMatch } from './commerce-price.js';
import type { ActionApproval } from '@intafaced/contracts';
import { marketActionPayloadHash, readApprovalIds, type ActionApprovalConsumer } from '../action-approval-consume.js';
import { commissionOfSnapshot, queryOpsSales, type OpsSalesPage, type OpsSalesQuery } from '../ops/ops-sales.js';
import {
  affiliateLegAfterMarketPurchase,
  fireAffiliateAccrue,
  NoopAffiliateAccrue,
  type AffiliateAccruePort,
} from '../affiliate-accrue.js';
import { fireAffiliatePayout, NoopAffiliatePayout, type AffiliatePayoutPort } from '../affiliate-payout.js';
import {
  listingCategoryEnum,
  MARKET_CATEGORY_BUSINESS_KEY_REQUIRED,
  MARKET_CATEGORY_INVALID,
  MARKET_CATEGORY_NOT_WRITTEN,
  MARKET_CATEGORY_REASON_SHORT,
  optionalListingCategory,
  requireListingCategory,
} from './listing-categories.js';
import { MARKET_OPS_SCOPE, MarketError, type PublicVendorProfile, type VendorService } from '../vendor-service.js';
import { PAID_STATUSES, toPurchase, type PurchaseRecord, type PurchaseRow, type PurchaseStatus } from './purchase-record.js';
import { marketPost, postWithReceipt, requireMatchingReceipt } from './ledger-receipt.js';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { MarketLedger } from '../ledger-client.js';
import { claimFlow, HeldPurchases, MARKET_PURCHASE_ALREADY_HELD, type PurchaseHoldConfig, type RefundPolicy } from './held-purchase.js';

export type { PurchaseFlow, PurchaseRecord, PurchaseStatus } from './purchase-record.js';

const MARKET_PUBLIC_LISTINGS_LIST_LIMIT_UNSET = 'market.public_listings_list_limit_unset' as const;

const MARKET_MY_LISTINGS_LIST_LIMIT_UNSET = 'market.my_listings_list_limit_unset' as const;

const MARKET_MY_PURCHASES_LIST_LIMIT_UNSET = 'market.my_purchases_list_limit_unset' as const;

export function assertPublicListingsListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new MarketError(MARKET_PUBLIC_LISTINGS_LIST_LIMIT_UNSET, MARKET_PUBLIC_LISTINGS_LIST_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new MarketError(MARKET_PUBLIC_LISTINGS_LIST_LIMIT_UNSET, MARKET_PUBLIC_LISTINGS_LIST_LIMIT_UNSET);
  }
  return Math.min(50, n);
}

export function assertMyListingsListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new MarketError(MARKET_MY_LISTINGS_LIST_LIMIT_UNSET, MARKET_MY_LISTINGS_LIST_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new MarketError(MARKET_MY_LISTINGS_LIST_LIMIT_UNSET, MARKET_MY_LISTINGS_LIST_LIMIT_UNSET);
  }
  return Math.min(50, n);
}

export function assertMyPurchasesListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new MarketError(MARKET_MY_PURCHASES_LIST_LIMIT_UNSET, MARKET_MY_PURCHASES_LIST_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new MarketError(MARKET_MY_PURCHASES_LIST_LIMIT_UNSET, MARKET_MY_PURCHASES_LIST_LIMIT_UNSET);
  }
  return Math.min(50, n);
}

export type OfferType = 'one_time' | 'subscription';
/** `in_review` and `rejected` are the founders' listing review (`listing-review.ts`): neither is on sale. */
export type ListingStatus = 'in_review' | 'rejected' | 'active' | 'archived' | 'taken_down';
export type ListingSort = 'newest' | 'priceAsc' | 'priceDesc' | 'title';

const SellableStateRow = z.object({
  listing_status: z.enum(['in_review', 'rejected', 'active', 'archived', 'taken_down']),
  vendor_status: z.enum(['applied', 'approved', 'rejected', 'suspended']).nullable(),
  vendor_has_slot: z.boolean(),
  listing_has_slot: z.boolean(),
});

export function listingReviewState(
  listingStatus: ListingStatus,
  vendorStatus: 'applied' | 'approved' | 'rejected' | 'suspended',
): ListingReviewState {
  if (listingStatus === 'taken_down') return 'taken_down';
  if (listingStatus === 'in_review' || listingStatus === 'rejected') return listingStatus;
  return vendorStatus === 'applied' ? 'in_review' : vendorStatus;
}

export type ReviewedListingRecord = ListingRecord & { reviewState: ListingReviewState; reviewReason: string | null };

function listingReviewReason(row: { status: ListingStatus; review_reason?: string | null; taken_down_reason?: string | null }) {
  if (row.status === 'rejected') return row.review_reason ?? null;
  if (row.status === 'taken_down') return row.taken_down_reason ?? null;
  return null;
}

const MARKET_LISTINGS_SORT_UNSET = 'market.listings_sort_unset' as const;
const MARKET_LISTINGS_SORT_UNKNOWN = 'market.listings_sort_unknown' as const;
const MARKET_LISTINGS_CURSOR_INVALID = 'market.listings_cursor_invalid' as const;
const MARKET_LISTING_TAKEN_DOWN = 'market.listing_taken_down' as const;
const MARKET_TAKEDOWN_REASON_SHORT = 'market.takedown_reason_short' as const;
const MARKET_TAKEDOWN_APPROVAL_MISMATCH = 'market.takedown_approval_mismatch' as const;
const MARKET_CLIENT_REQUEST_ID_REQUIRED = 'market.client_request_id_required' as const;
const MARKET_IDEMPOTENCY_CONFLICT = 'market.idempotency_conflict' as const;
const MARKET_EARNINGS_WINDOW_UNSET = 'market.earnings_window_unset' as const;
const MARKET_EARNINGS_VENDOR_REQUIRED = 'market.earnings_vendor_required' as const;
const MARKET_OPS_REQUIRED = 'market.ops_required' as const;

const LISTING_SORTS: readonly ListingSort[] = ['newest', 'priceAsc', 'priceDesc', 'title'];
const CATALOGUE_BATCH = 64;

export interface ListingRecord {
  id: string;
  vendorId: string;
  title: string;
  description: string;
  offerType: OfferType;
  assetId: string;
  price: string;
  periodSeconds: number | null;
  status: ListingStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PublicListingRecord extends ReviewedListingRecord {
  vendorListingCount: number;
}

export interface PublicListingDetail {
  listing: ListingRecord;
  vendor: PublicVendorProfile;
  activeListingCount: number;
}

export interface PublicListingsPage {
  items: PublicListingRecord[];
  nextCursor: string | null;
}

export interface EarningsSale {
  purchaseId: string;
  listingId: string;
  assetId: string;
  gross: string;
  commission: string;
  net: string;
  ledgerTxId: string;
  settledAt: string;
}

export interface EarningsAsset {
  assetId: string;
  gross: string;
  commission: string;
  net: string;
}

export interface EarningsReport {
  from: string;
  to: string;
  assets: EarningsAsset[];
  sales: EarningsSale[];
}

export interface TakedownResult {
  listingId: string;
  status: 'taken_down';
  reason: string;
  actorId: string;
  takenDownAt: string;
}

export interface ListingCategoryResult {
  listingId: string;
  category: string;
  actorId: string;
  reason: string;
  businessKey: string;
  recordedAt: string;
}

interface CategoryEventRow {
  id: string;
  business_key: string;
  listing_id: string;
  category: string;
  actor_id: string;
  reason: string;
  created_at: Date;
}

function toCategoryResult(row: CategoryEventRow): ListingCategoryResult {
  return {
    listingId: row.listing_id,
    category: row.category,
    actorId: row.actor_id,
    reason: row.reason,
    businessKey: row.business_key,
    recordedAt: row.created_at.toISOString(),
  };
}

function sameCategoryEvent(
  row: CategoryEventRow,
  filed: { listingId: string; category: string; reason: string; actorId: string },
): boolean {
  return (
    row.listing_id === filed.listingId && row.category === filed.category && row.reason === filed.reason && row.actor_id === filed.actorId
  );
}

function postgresCode(err: unknown): string {
  return err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
}

interface ListingRow {
  id: string;
  vendor_id: string;
  title: string;
  description: string;
  offer_type: OfferType;
  asset_id: string;
  price: unknown;
  period_seconds: number | string | null;
  category?: string | null;
  status: ListingStatus;
  created_at: Date;
  updated_at: Date;
  review_reason?: string | null;
  taken_down_reason?: string | null;
  vendor_listing_count?: string;
  created_us?: string;
}

function toListing(row: ListingRow): ListingRecord {
  return {
    id: row.id,
    vendorId: row.vendor_id,
    title: row.title,
    description: row.description,
    offerType: row.offer_type,
    assetId: row.asset_id,
    price: decimalPriceFromDriver(row.price),
    periodSeconds: row.period_seconds == null || row.period_seconds === '' ? null : Number(row.period_seconds),
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const isPaid = (status: PurchaseStatus): boolean => (PAID_STATUSES as readonly string[]).includes(status);

export interface SubscriptionAccess {
  granted: true;
  listingId: string;
  buyerId: string;
  accessUntil: string;
}

const saleCall = (p: PurchaseRecord, price: Amount, commissionBps: number): PostRecipeCall => ({
  recipe: 'marketPurchase',
  input: {
    purchaseId: p.id,
    listingId: p.listingId,
    buyerId: p.buyerId,
    vendorUserId: p.vendorUserId,
    assetId: p.assetId,
    price: formatAmount(price),
    commissionBps,
  },
});

function addSeconds(from: Date, seconds: number): Date {
  return new Date(from.getTime() + seconds * 1000);
}

export interface CommerceConfig {
  commissionBps: number | null;
  affiliateAccrue?: AffiliateAccruePort;
  affiliatePayout?: AffiliatePayoutPort;
  now?: () => Date;
  hold?: PurchaseHoldConfig;
  onSweepError?: (purchaseId: string, err: unknown) => void;
}

export class CommerceService {
  private readonly affiliateAccrue: AffiliateAccruePort;
  private readonly affiliatePayout: AffiliatePayoutPort;
  readonly held: HeldPurchases;

  constructor(
    private readonly sql: Sql,
    private readonly vendors: VendorService,
    private readonly ledger: MarketLedger,
    private readonly config: CommerceConfig,
  ) {
    this.affiliateAccrue = config.affiliateAccrue ?? new NoopAffiliateAccrue();
    this.affiliatePayout = config.affiliatePayout ?? new NoopAffiliatePayout();
    this.held = new HeldPurchases({
      sql,
      ledger,
      now: () => this.now(),
      refundPolicy: () => config.hold?.refundPolicy ?? null,
      afterRelease: (purchase, price) => this.afterHeldRelease(purchase, price),
      onSweepError: config.onSweepError,
    });
  }

  private now(): Date {
    return this.config.now?.() ?? new Date();
  }

  programme(): {
    commissionBps: number | null;
    commissionConfigured: boolean;
    purchaseHold: boolean;
    refundWindowSeconds: number | null;
    refundPolicy: RefundPolicy | null;
  } {
    return {
      commissionBps: this.config.commissionBps,
      commissionConfigured: this.config.commissionBps !== null,
      purchaseHold: this.config.hold?.on === true,
      refundWindowSeconds: this.config.hold?.on ? this.config.hold.refundWindowSeconds : null,
      refundPolicy: this.config.hold?.refundPolicy ?? null,
    };
  }

  private requireCommissionConfigured(): number {
    if (this.config.commissionBps === null) {
      throw new MarketError(
        'House commission rate is not configured — marketplace commerce refuses until the owner sets MARKET_HOUSE_COMMISSION_BPS',
        'market.commission_not_configured',
      );
    }
    return this.config.commissionBps;
  }

  async createListing(input: {
    userId: string;
    title: string;
    description: string;
    offerType: OfferType;
    assetId: string;
    price: string;
    periodSeconds?: number | null;
    category?: string | null;
    /**
     * Written `in_review` for the founders' listing review (MC-market-03) instead of `active`: it holds its slot and is
     * on no public list until two founders approve it.
     */
    submitForReview?: boolean;
  }): Promise<ListingRecord> {
    this.requireCommissionConfigured();

    const periodSeconds = this.resolveCreatePeriod(input.offerType, input.periodSeconds);

    const title = input.title.trim();
    const description = input.description.trim();
    const assetId = input.assetId.trim();
    if (!title) throw new MarketError('A listing needs a title', 'market.listing_title_required');
    if (!description) throw new MarketError('A listing needs a description', 'market.listing_description_required');
    if (!assetId) throw new MarketError('A listing needs an asset id', 'market.listing_asset_required');

    let price;
    try {
      price = parseAmount(input.price);
    } catch {
      throw new MarketError('Listing price must be a positive decimal string', 'market.listing_invalid_price');
    }
    if (price <= 0n) {
      throw new MarketError('Listing price must be positive', 'market.listing_invalid_price');
    }

    const vendor = await this.vendors.myVendor(input.userId);
    if (!vendor) {
      throw new MarketError('You have not applied to be a vendor', 'market.vendor_not_found');
    }
    if (vendor.status !== 'approved') {
      throw new MarketError('Only an approved vendor can create listings', 'market.vendor_not_approved');
    }

    const category = this.categoryForCreate(input.offerType, input.category);

    const priceStr = formatAmount(price);

    const inserted = await this.sql<ListingRow[]>`
      INSERT INTO market.listings (
        vendor_id, title, description, offer_type, asset_id, price, period_seconds, status, category, review_submitted_at
      )
      VALUES (
        ${vendor.id},
        ${title},
        ${description},
        ${input.offerType},
        ${assetId},
        ${priceStr}::numeric,
        ${periodSeconds},
        ${input.submitForReview ? 'in_review' : 'active'},
        ${category},
        ${input.submitForReview ? new Date() : null}
      )
      RETURNING *
    `;
    const row = inserted[0];
    if (!row) throw new MarketError('Listing insert returned no row', 'market.listing_not_written');

    try {
      await this.vendors.claimSlot({ userId: input.userId, ref: row.id });
    } catch (err) {
      await this.sql`DELETE FROM market.listings WHERE id = ${row.id}`;
      throw err;
    }

    return toListing(row);
  }

  listingCategories(): readonly string[] {
    return listingCategoryEnum();
  }

  private categoryForCreate(offerType: OfferType, category: string | null | undefined): string | null {
    if (offerType === 'subscription') {
      if (category != null && category.trim() !== '') {
        throw new MarketError(MARKET_CATEGORY_INVALID, MARKET_CATEGORY_INVALID);
      }
      return null;
    }
    return optionalListingCategory(category);
  }

  async createNonStrategyListing(input: {
    userId: string;
    title: string;
    description: string;
    assetId: string;
    price?: string | null;
    category?: string | null;
  }): Promise<ListingRecord & { category: string }> {
    const category = requireListingCategory(input.category);
    if (input.price == null || input.price.trim() === '') {
      throw new MarketError('Listing price must be a positive decimal string', 'market.listing_invalid_price');
    }
    const row = await this.createListing({
      userId: input.userId,
      title: input.title,
      description: input.description,
      offerType: 'one_time',
      assetId: input.assetId,
      price: input.price,
      category,
    });
    return { ...row, category };
  }

  async archiveListing(input: { userId: string; listingId: string }): Promise<ListingRecord> {
    const listing = await this.requireOwnedListing(input.userId, input.listingId);
    if (listing.status === 'taken_down') {
      throw new MarketError(MARKET_LISTING_TAKEN_DOWN, MARKET_LISTING_TAKEN_DOWN);
    }
    if (listing.status === 'archived') return listing;

    const updated = await this.sql<ListingRow[]>`
      UPDATE market.listings
         SET status = 'archived', updated_at = now()
       WHERE id = ${input.listingId}
      RETURNING *
    `;
    const row = updated[0];
    if (!row) throw new MarketError('No listing with that id', 'market.listing_not_found');
    try {
      await this.vendors.releaseSlot({ userId: input.userId, ref: input.listingId });
    } catch {}
    return toListing(row);
  }

  async myListings(userId: string, opts?: { limit?: number }): Promise<ReviewedListingRecord[]> {
    const limit = assertMyListingsListLimit(opts?.limit);
    const mine = await this.vendors.myVendor(userId);
    if (!mine) return [];
    const rows = await this.sql<ListingRow[]>`
      SELECT * FROM market.listings
       WHERE vendor_id = ${mine.id}
       ORDER BY created_at DESC
       LIMIT ${limit}
    `;
    return rows.map((row) => ({
      ...toListing(row),
      reviewState: listingReviewState(row.status, mine.status),
      reviewReason: listingReviewReason(row),
    }));
  }

  async getListing(listingId: string): Promise<ListingRecord | null> {
    const [row] = await this.sql<ListingRow[]>`SELECT * FROM market.listings WHERE id = ${listingId}`;
    return row ? toListing(row) : null;
  }

  async publicListing(listingId: string): Promise<PublicListingDetail | null> {
    this.requireCommissionConfigured();
    const [row] = await this.sql<ListingRow[]>`
      SELECT id, vendor_id, title, description, offer_type, asset_id, price::text AS price,
             period_seconds, status, created_at, updated_at
        FROM market.listings
       WHERE id = ${listingId}
    `;
    if (!row || row.status !== 'active') return null;
    if (row.offer_type === 'subscription' && (row.period_seconds == null || row.period_seconds === '')) return null;

    const eligibility = await this.vendors.listingEligibility({ vendorId: row.vendor_id });
    if (!eligibility.listed) return null;
    if (!(await this.listingHoldsLiveSlot(row.id, row.vendor_id))) return null;
    const entitled = await this.vendors.entitledListingRefs(row.vendor_id);
    if (!entitled.has(row.id)) return null;
    const vendor = await this.vendors.publicProfile(row.vendor_id);
    if (!vendor) return null;

    const [countRow] = await this.sql<Array<{ n: string }>>`
      SELECT count(*)::text AS n
        FROM market.listings
       WHERE vendor_id = ${row.vendor_id}
         AND status = 'active'
    `;
    const activeListingCount = Number(countRow?.n);
    if (!Number.isInteger(activeListingCount) || activeListingCount < 1) {
      throw new MarketError('market.vendor_listing_count_unreadable', 'market.vendor_listing_count_unreadable');
    }
    return { listing: toListing(row), vendor, activeListingCount };
  }

  async publicListings(opts?: { limit?: number }): Promise<ReviewedListingRecord[]> {
    const limit = assertPublicListingsListLimit(opts?.limit);
    if (this.config.commissionBps === null) return [];
    const rows = await this.sql<ListingRow[]>`
      SELECT * FROM market.listings
       WHERE status = 'active'
         AND (
           offer_type = 'one_time'
           OR (offer_type = 'subscription' AND period_seconds IS NOT NULL)
         )
       ORDER BY created_at ASC, id ASC
       LIMIT ${limit * 3}
    `;
    const out: ReviewedListingRecord[] = [];
    for (const row of rows) {
      if (out.length >= limit) break;
      try {
        const elig = await this.vendors.listingEligibility({ vendorId: row.vendor_id });
        if (!elig.listed) continue;
        if (!(await this.listingHoldsLiveSlot(row.id, row.vendor_id))) continue;
        const entitled = await this.vendors.entitledListingRefs(row.vendor_id);
        if (!entitled.has(row.id)) continue;
        out.push({ ...toListing(row), reviewState: listingReviewState(row.status, 'approved'), reviewReason: null });
      } catch (err) {
        if (err instanceof MarketError && err.code === 'market.stake_unavailable') continue;
        throw err;
      }
    }
    return out;
  }

  async publicListingsByCategory(opts?: {
    category?: string | null;
    limit?: number;
  }): Promise<Array<ReviewedListingRecord & { category: string }>> {
    const limit = assertPublicListingsListLimit(opts?.limit);
    const category = requireListingCategory(opts?.category ?? null);
    if (this.config.commissionBps === null) return [];
    const rows = await this.sql<ListingRow[]>`
      SELECT * FROM market.listings
       WHERE status = 'active'
         AND offer_type = 'one_time'
         AND category = ${category}
       ORDER BY created_at ASC, id ASC
       LIMIT ${limit * 3}
    `;
    const out: Array<ReviewedListingRecord & { category: string }> = [];
    for (const row of rows) {
      if (out.length >= limit) break;
      if (row.category !== category) continue;
      try {
        const elig = await this.vendors.listingEligibility({ vendorId: row.vendor_id });
        if (!elig.listed) continue;
        if (!(await this.listingHoldsLiveSlot(row.id, row.vendor_id))) continue;
        const entitled = await this.vendors.entitledListingRefs(row.vendor_id);
        if (!entitled.has(row.id)) continue;
        out.push({ ...toListing(row), reviewState: listingReviewState(row.status, 'approved'), reviewReason: null, category });
      } catch (err) {
        if (err instanceof MarketError && err.code === 'market.stake_unavailable') continue;
        throw err;
      }
    }
    return out;
  }

  async publicListingsPage(opts?: {
    q?: string | undefined;
    offerType?: OfferType | undefined;
    assetId?: string | undefined;
    sort?: string | undefined;
    limit?: number | undefined;
    cursor?: string | undefined;
  }): Promise<PublicListingsPage> {
    const limit = assertPublicListingsListLimit(opts?.limit);
    const sort = resolveListingSort(opts?.sort);
    if (this.config.commissionBps === null) return { items: [], nextCursor: null };
    const cursor = decodeListingCursor(opts?.cursor, sort);
    const offerType = opts?.offerType ?? null;
    const assetId = opts?.assetId?.trim() ? opts.assetId.trim() : null;
    const needle = opts?.q?.trim() ? opts.q.trim().toLowerCase() : null;
    const items: PublicListingRecord[] = [];
    let scan = cursor;
    for (;;) {
      const rows = await this.catalogueBatch(sort, scan, offerType, assetId, needle);
      if (rows.length === 0) return { items, nextCursor: null };
      for (const row of rows) {
        scan = cursorFromRow(sort, row);
        if (!(await this.catalogueRowVisible(row))) continue;
        items.push(toPublicListing(row));
        if (items.length === limit) {
          return { items, nextCursor: encodeListingCursor(scan) };
        }
      }
      if (rows.length < CATALOGUE_BATCH) return { items, nextCursor: null };
    }
  }

  async subscribe(_input?: { listingId?: string }): Promise<never> {
    throw new MarketError(
      'Automatic recurring subscribe is not built — buy one period with purchase',
      'market.subscription_recurring_not_built',
    );
  }

  async purchase(input: { buyerId: string; listingId: string; purchaseId: string }): Promise<PurchaseRecord> {
    if (!input.purchaseId?.trim()) {
      throw new MarketError('purchaseId is required', 'market.purchase_id_required');
    }

    const resumed = await this.resumePostedPurchase(input);
    if (resumed) return resumed;

    const commissionBps = this.requireCommissionConfigured();

    const listing = await this.getListing(input.listingId);
    if (listing?.status === 'taken_down') {
      throw new MarketError(MARKET_LISTING_TAKEN_DOWN, MARKET_LISTING_TAKEN_DOWN);
    }
    if (!listing || listing.status !== 'active') {
      throw new MarketError('No active listing with that id', 'market.listing_not_found');
    }
    if (listing.offerType === 'subscription') {
      this.requireSubscriptionPeriod(listing);
      await this.assertNotCancelled(listing.id, input.buyerId);
    }

    await this.assertListingSellable(listing);

    const [vendorRow] = await this.sql<Array<{ user_id: string }>>`
      SELECT user_id FROM market.vendors WHERE id = ${listing.vendorId}
    `;
    if (!vendorRow) {
      throw new MarketError('No vendor for that listing', 'market.vendor_not_found');
    }
    if (vendorRow.user_id === input.buyerId) {
      throw new MarketError('You cannot buy your own listing', 'market.purchase_self');
    }

    const price = this.positiveDecimalPrice(listing.price);
    const flow = await this.claimFlowFor(input.purchaseId, input.buyerId);
    if (listing.offerType === 'subscription') await this.assertNoOtherHeld(listing.id, input.buyerId, input.purchaseId);

    const claimed = await this.claimPurchase({
      purchaseId: input.purchaseId,
      listingId: listing.id,
      buyerId: input.buyerId,
      price: formatAmount(price),
      commissionBps,
      ...flow,
    });
    if (claimed.status === 'settled' || claimed.status === 'held' || claimed.status === 'released' || claimed.status === 'refunded') {
      return this.ensureSubscriptionAccess(claimed, listing);
    }
    if (claimed.status === 'rejected') {
      throw new MarketError(claimed.rejectionCode ?? 'Purchase previously rejected', 'market.purchase_conflict');
    }

    const liveListing = await this.getListing(claimed.listingId);
    if (liveListing?.status === 'taken_down') {
      throw new MarketError(MARKET_LISTING_TAKEN_DOWN, MARKET_LISTING_TAKEN_DOWN);
    }
    if (!liveListing || liveListing.status !== 'active') {
      throw new MarketError('No active listing with that id', 'market.listing_not_found');
    }
    await this.assertListingSellable(liveListing);
    if (liveListing.offerType === 'subscription') {
      if (this.paidPeriodSeconds(claimed) == null) {
        throw new MarketError(
          'This subscription listing has no period — it cannot be sold until the vendor sets one',
          'market.subscription_period_unset',
        );
      }
      await this.assertNotCancelled(liveListing.id, claimed.buyerId);
    }

    const snapshotPrice = this.positiveDecimalPrice(claimed.price);
    const snapshotBps = claimed.commissionBps;

    if (claimed.flow === 'hold') return this.ensureSubscriptionAccess(await this.held.hold(claimed), liveListing);

    const tx = await postWithReceipt(this.ledger, saleCall(claimed, snapshotPrice, snapshotBps));

    await this.notifyMarketAffiliateAccrue(claimed, snapshotPrice, snapshotBps);
    await this.notifyMarketAffiliatePayout(claimed, snapshotPrice, snapshotBps);

    const settledAtIso = this.now().toISOString();
    const settledRows = await this.sql<PurchaseRow[]>`
      UPDATE market.purchases
         SET status = 'settled',
             ledger_tx_id = ${tx.id},
             settled_at = ${settledAtIso}::timestamptz,
             rejection_code = NULL
       WHERE id = ${claimed.id}
         AND status = 'pending'
      RETURNING *
    `;
    const settled = settledRows[0];
    if (settled) return this.ensureSubscriptionAccess(toPurchase(settled), liveListing);

    const [reload] = await this.sql<PurchaseRow[]>`
      SELECT * FROM market.purchases WHERE id = ${claimed.id}
    `;
    if (reload?.status === 'settled') return this.ensureSubscriptionAccess(toPurchase(reload), liveListing);
    if (reload?.status === 'rejected') {
      throw new MarketError(reload.rejection_code ?? 'Purchase previously rejected', 'market.purchase_conflict');
    }
    throw new MarketError('Purchase settle returned no row', 'market.purchase_not_written');
  }

  private async notifyMarketAffiliateAccrue(claimed: PurchaseRecord, snapshotPrice: Amount, snapshotBps: number): Promise<void> {
    await fireAffiliateAccrue(
      this.affiliateAccrue,
      affiliateLegAfterMarketPurchase({
        purchaseId: claimed.id,
        vendorUserId: claimed.vendorUserId,
        snapshotPrice,
        snapshotBps,
        feeAsset: claimed.assetId,
      }),
    );
  }

  private async notifyMarketAffiliatePayout(claimed: PurchaseRecord, snapshotPrice: Amount, snapshotBps: number): Promise<void> {
    await fireAffiliatePayout(
      this.affiliatePayout,
      affiliateLegAfterMarketPurchase({
        purchaseId: claimed.id,
        vendorUserId: claimed.vendorUserId,
        snapshotPrice,
        snapshotBps,
        feeAsset: claimed.assetId,
      }),
    );
  }

  private async afterHeldRelease(released: PurchaseRecord, snapshotPrice: Amount): Promise<void> {
    await this.notifyMarketAffiliateAccrue(released, snapshotPrice, released.commissionBps);
    await this.notifyMarketAffiliatePayout(released, snapshotPrice, released.commissionBps);
  }

  async purchasesOf(buyerId: string, opts?: { limit?: number }): Promise<PurchaseRecord[]> {
    const limit = assertMyPurchasesListLimit(opts?.limit);
    const rows = await this.sql<PurchaseRow[]>`
      SELECT * FROM market.purchases WHERE buyer_id = ${buyerId} ORDER BY created_at DESC
       LIMIT ${limit}
    `;
    return rows.map(toPurchase);
  }

  opsSales(input: OpsSalesQuery): Promise<OpsSalesPage> {
    return queryOpsSales(this.sql, input);
  }

  async myEarnings(input: { userId: string; from?: string | undefined; to?: string | undefined }): Promise<EarningsReport> {
    const window = requireEarningsWindow(input.from, input.to);
    const mine = await this.vendors.myVendor(input.userId);
    if (!mine || (mine.status !== 'approved' && mine.status !== 'suspended')) {
      throw new MarketError(MARKET_EARNINGS_VENDOR_REQUIRED, MARKET_EARNINGS_VENDOR_REQUIRED);
    }
    const fromIso = window.from.toISOString();
    const toIso = window.to.toISOString();
    const rows = await this.sql<
      Array<{
        id: string;
        listing_id: string;
        asset_id: string;
        price: string;
        commission_bps: number;
        ledger_tx_id: string | null;
        settled_at: Date;
      }>
    >`
      SELECT id, listing_id, asset_id, price::text AS price, commission_bps,
             CASE WHEN status = 'released' THEN outcome_tx_id ELSE ledger_tx_id END AS ledger_tx_id, settled_at
        FROM market.purchases
       WHERE vendor_id = ${mine.id}
         AND status IN ('settled', 'released')
         AND settled_at >= ${fromIso}::timestamptz
         AND settled_at <= ${toIso}::timestamptz
       ORDER BY settled_at ASC, id ASC
    `;
    const byAsset = new Map<string, { gross: Amount; commission: Amount; net: Amount }>();
    const sales: EarningsSale[] = [];
    for (const row of rows) {
      if (!row.ledger_tx_id || !row.settled_at) {
        throw new MarketError('Settled purchase is missing its ledger posting', 'market.purchase_not_written');
      }
      const gross = parseAmount(row.price);
      const commission = commissionOfSnapshot(row.price, row.commission_bps);
      const net = sub(gross, commission);
      const bucket = byAsset.get(row.asset_id) ?? { gross: 0n, commission: 0n, net: 0n };
      bucket.gross += gross;
      bucket.commission += commission;
      bucket.net += net;
      byAsset.set(row.asset_id, bucket);
      sales.push({
        purchaseId: row.id,
        listingId: row.listing_id,
        assetId: row.asset_id,
        gross: formatAmount(gross),
        commission: formatAmount(commission),
        net: formatAmount(net),
        ledgerTxId: row.ledger_tx_id,
        settledAt: row.settled_at.toISOString(),
      });
    }
    const assets = [...byAsset.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([assetId, bucket]) => ({
        assetId,
        gross: formatAmount(bucket.gross),
        commission: formatAmount(bucket.commission),
        net: formatAmount(bucket.net),
      }));
    return { from: fromIso, to: toIso, assets, sales };
  }

  async setListingCategory(input: {
    actorId: string;
    actorScope: string;
    listingId: string;
    category: string | null | undefined;
    reason: string;
    businessKey: string;
  }): Promise<ListingCategoryResult> {
    if (input.actorScope !== MARKET_OPS_SCOPE) {
      throw new MarketError(MARKET_OPS_REQUIRED, MARKET_OPS_REQUIRED);
    }
    const businessKey = input.businessKey?.trim() ?? '';
    if (!businessKey || businessKey.length > 128) {
      throw new MarketError(MARKET_CATEGORY_BUSINESS_KEY_REQUIRED, MARKET_CATEGORY_BUSINESS_KEY_REQUIRED);
    }
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 10 || reason.length > 2000) {
      throw new MarketError(MARKET_CATEGORY_REASON_SHORT, MARKET_CATEGORY_REASON_SHORT);
    }
    const category = requireListingCategory(input.category);
    const filed = { listingId: input.listingId, category, reason, actorId: input.actorId };
    try {
      return await transaction(this.sql, async (tx) => {
        const [prior] = await tx<CategoryEventRow[]>`
          SELECT * FROM market.listing_category_events WHERE business_key = ${businessKey} FOR UPDATE
        `;
        if (prior) {
          if (!sameCategoryEvent(prior, filed)) {
            throw new MarketError(MARKET_IDEMPOTENCY_CONFLICT, MARKET_IDEMPOTENCY_CONFLICT);
          }
          return toCategoryResult(prior);
        }
        const [locked] = await tx<ListingRow[]>`
          SELECT * FROM market.listings WHERE id = ${input.listingId} FOR UPDATE
        `;
        if (!locked) throw new MarketError('No listing with that id', 'market.listing_not_found');
        if (locked.offer_type !== 'one_time') {
          throw new MarketError(MARKET_CATEGORY_INVALID, MARKET_CATEGORY_INVALID);
        }
        const [updated] = await tx<Array<{ id: string }>>`
          UPDATE market.listings
             SET category = ${category}, updated_at = now()
           WHERE id = ${input.listingId}
          RETURNING id
        `;
        if (!updated) throw new MarketError('No listing with that id', 'market.listing_not_found');
        const [inserted] = await tx<CategoryEventRow[]>`
          INSERT INTO market.listing_category_events (
            business_key, listing_id, category, actor_id, reason
          ) VALUES (
            ${businessKey},
            ${input.listingId},
            ${category},
            ${input.actorId},
            ${reason}
          )
          RETURNING *
        `;
        if (!inserted) throw new MarketError(MARKET_CATEGORY_NOT_WRITTEN, MARKET_CATEGORY_NOT_WRITTEN);
        return toCategoryResult(inserted);
      });
    } catch (err) {
      if (err instanceof MarketError) throw err;
      if (postgresCode(err) !== '23505') throw err;
      const [prior] = await this.sql<CategoryEventRow[]>`
        SELECT * FROM market.listing_category_events WHERE business_key = ${businessKey}
      `;
      if (prior && sameCategoryEvent(prior, filed)) return toCategoryResult(prior);
      throw new MarketError(MARKET_IDEMPOTENCY_CONFLICT, MARKET_IDEMPOTENCY_CONFLICT);
    }
  }

  async takedownListing(
    input: {
      actorId: string;
      actorScope: string;
      listingId: string;
      reason: string;
      approvalId?: string | null;
      operationId?: string | null;
      clientRequestId: string;
    },
    approvals: ActionApprovalConsumer,
  ): Promise<TakedownResult> {
    if (input.actorScope !== MARKET_OPS_SCOPE) {
      throw new MarketError(MARKET_OPS_REQUIRED, MARKET_OPS_REQUIRED);
    }
    const clientRequestId = input.clientRequestId?.trim() ?? '';
    if (!clientRequestId || clientRequestId.length > 128) {
      throw new MarketError(MARKET_CLIENT_REQUEST_ID_REQUIRED, MARKET_CLIENT_REQUEST_ID_REQUIRED);
    }
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 10 || reason.length > 2000) {
      throw new MarketError(MARKET_TAKEDOWN_REASON_SHORT, MARKET_TAKEDOWN_REASON_SHORT);
    }
    const ids = readApprovalIds(input);
    const [prior] = await this.sql<Array<{ listing_id: string; result: TakedownResult }>>`
      SELECT listing_id, result FROM market.listing_takedowns WHERE client_request_id = ${clientRequestId}
    `;
    if (prior) {
      if (prior.listing_id !== input.listingId) {
        throw new MarketError(MARKET_IDEMPOTENCY_CONFLICT, MARKET_IDEMPOTENCY_CONFLICT);
      }
      const stored = prior.result as TakedownResult | string;
      return typeof stored === 'string' ? (JSON.parse(stored) as TakedownResult) : stored;
    }
    const listing = await this.getListing(input.listingId);
    if (!listing) throw new MarketError('No listing with that id', 'market.listing_not_found');
    if (listing.status === 'taken_down') {
      throw new MarketError(MARKET_LISTING_TAKEN_DOWN, MARKET_LISTING_TAKEN_DOWN);
    }
    const payloadHash = marketActionPayloadHash('market.takedown', { listingId: input.listingId, reason });
    const consumed = await approvals.consume({
      approvalId: ids.approvalId,
      operationId: ids.operationId,
      payloadHash,
      targetService: 'svc-market',
      targetId: input.listingId,
      expectedVersion: '1',
    });
    assertTakedownApproval(consumed, input.listingId, payloadHash);
    return transaction(this.sql, async (tx) => {
      const [locked] = await tx<ListingRow[]>`
        SELECT * FROM market.listings WHERE id = ${input.listingId} FOR UPDATE
      `;
      if (!locked) throw new MarketError('No listing with that id', 'market.listing_not_found');
      if (locked.status === 'taken_down') {
        throw new MarketError(MARKET_LISTING_TAKEN_DOWN, MARKET_LISTING_TAKEN_DOWN);
      }
      const [updated] = await tx<Array<{ taken_down_at: Date }>>`
        UPDATE market.listings
           SET status = 'taken_down',
               taken_down_reason = ${reason},
               taken_down_actor_id = ${input.actorId},
               taken_down_at = now(),
               updated_at = now()
         WHERE id = ${input.listingId}
           AND status <> 'taken_down'
        RETURNING taken_down_at
      `;
      if (!updated?.taken_down_at) {
        throw new MarketError(MARKET_LISTING_TAKEN_DOWN, MARKET_LISTING_TAKEN_DOWN);
      }
      await tx`
        UPDATE market.vendor_slots
           SET released_at = now()
         WHERE vendor_id = ${locked.vendor_id}
           AND ref = ${input.listingId}
           AND released_at IS NULL
      `;
      const result: TakedownResult = {
        listingId: input.listingId,
        status: 'taken_down',
        reason,
        actorId: input.actorId,
        takenDownAt: updated.taken_down_at.toISOString(),
      };
      await tx`
        INSERT INTO market.listing_takedowns (
          client_request_id, listing_id, actor_id, approval_id, reason, result
        ) VALUES (
          ${clientRequestId},
          ${input.listingId},
          ${input.actorId},
          ${ids.approvalId},
          ${reason},
          ${tx.json(JSON.parse(JSON.stringify(result)))}
        )
      `;
      return result;
    });
  }

  async cancelSubscription(input: {
    buyerId: string;
    listingId: string;
  }): Promise<{ listingId: string; buyerId: string; cancelledAt: string }> {
    const listing = await this.getListing(input.listingId);
    if (!listing || listing.offerType !== 'subscription') {
      throw new MarketError('No subscription listing with that id', 'market.listing_not_found');
    }
    const paidUntil = await this.maxAccessUntil(listing.id, input.buyerId);
    if (!paidUntil) {
      throw new MarketError('No paid subscription to cancel', 'market.subscription_no_access');
    }
    const [existing] = await this.sql<Array<{ cancelled_at: Date | null }>>`
      SELECT cancelled_at FROM market.subscription_state
       WHERE listing_id = ${listing.id} AND buyer_id = ${input.buyerId}
    `;
    if (existing?.cancelled_at) {
      return { listingId: listing.id, buyerId: input.buyerId, cancelledAt: existing.cancelled_at.toISOString() };
    }
    const at = this.now();
    await this.sql`
      INSERT INTO market.subscription_state (listing_id, buyer_id, cancelled_at, updated_at)
      VALUES (${listing.id}, ${input.buyerId}, ${at.toISOString()}::timestamptz, ${at.toISOString()}::timestamptz)
      ON CONFLICT (listing_id, buyer_id) DO UPDATE
        SET cancelled_at = COALESCE(market.subscription_state.cancelled_at, EXCLUDED.cancelled_at),
            updated_at = EXCLUDED.updated_at
    `;
    const [row] = await this.sql<Array<{ cancelled_at: Date }>>`
      SELECT cancelled_at FROM market.subscription_state
       WHERE listing_id = ${listing.id} AND buyer_id = ${input.buyerId}
    `;
    if (!row?.cancelled_at) {
      throw new MarketError('Cancel did not persist', 'market.subscription_cancel_failed');
    }
    return { listingId: listing.id, buyerId: input.buyerId, cancelledAt: row.cancelled_at.toISOString() };
  }

  async subscriptionAccess(input: { buyerId: string; listingId: string }): Promise<SubscriptionAccess> {
    const listing = await this.getListing(input.listingId);
    if (!listing || listing.offerType !== 'subscription') {
      throw new MarketError('No subscription listing with that id', 'market.listing_not_found');
    }
    await this.stampMissingSubscriptionAccess(listing, input.buyerId);
    const paidUntil = await this.maxAccessUntil(listing.id, input.buyerId);
    if (!paidUntil) {
      throw new MarketError('No paid subscription access', 'market.subscription_no_access');
    }
    const cancelledAt = await this.cancelledAt(listing.id, input.buyerId);
    const now = this.now();
    if (now >= paidUntil) {
      if (cancelledAt) {
        throw new MarketError('Subscription was cancelled and the paid window has ended', 'market.subscription_cancelled');
      }
      throw new MarketError('Subscription access is past due', 'market.subscription_past_due');
    }
    return {
      granted: true,
      listingId: listing.id,
      buyerId: input.buyerId,
      accessUntil: paidUntil.toISOString(),
    };
  }

  private resolveCreatePeriod(offerType: OfferType, periodSeconds?: number | null): number | null {
    if (offerType === 'one_time') {
      if (periodSeconds != null) {
        throw new MarketError('One-time listings do not take a subscription period', 'market.period_not_applicable');
      }
      return null;
    }
    if (periodSeconds == null || !Number.isInteger(periodSeconds) || periodSeconds <= 0) {
      throw new MarketError(
        'Subscription listings need a period in whole seconds — no default cadence is invented',
        'market.subscription_period_unset',
      );
    }
    return periodSeconds;
  }

  private requireSubscriptionPeriod(listing: ListingRecord): number {
    if (listing.periodSeconds == null || !Number.isInteger(listing.periodSeconds) || listing.periodSeconds <= 0) {
      throw new MarketError(
        'This subscription listing has no period — it cannot be sold until the vendor sets one',
        'market.subscription_period_unset',
      );
    }
    return listing.periodSeconds;
  }

  private async claimFlowFor(purchaseId: string, buyerId: string): Promise<{ flow: 'pay' | 'hold'; refundWindowSeconds: number | null }> {
    const [row] = await this.sql<Array<{ flow: 'pay' | 'hold'; refund_window_seconds: number | null }>>`
      SELECT flow, refund_window_seconds FROM market.purchases WHERE id = ${purchaseId} AND buyer_id = ${buyerId}
    `;
    if (row) return { flow: row.flow, refundWindowSeconds: row.refund_window_seconds };
    return claimFlow(this.config.hold);
  }

  private paidPeriodSeconds(purchase: PurchaseRecord): number | null {
    const period = purchase.periodSeconds;
    if (period == null || !Number.isInteger(period) || period <= 0) return null;
    return period;
  }

  private async assertNotCancelled(listingId: string, buyerId: string): Promise<void> {
    const cancelledAt = await this.cancelledAt(listingId, buyerId);
    if (cancelledAt) {
      throw new MarketError('This subscription was cancelled — new access is stopped', 'market.subscription_cancelled');
    }
  }

  private async assertNoOtherHeld(listingId: string, buyerId: string, purchaseId: string): Promise<void> {
    const [row] = await this.sql<Array<{ id: string }>>`
      SELECT id FROM market.purchases
       WHERE listing_id = ${listingId}
         AND buyer_id = ${buyerId}
         AND id <> ${purchaseId}
         AND status = 'held'
       LIMIT 1
    `;
    if (row) {
      throw new MarketError(
        'Your last purchase of this subscription is still held — buy the next period once its refund window ends',
        MARKET_PURCHASE_ALREADY_HELD,
      );
    }
  }

  private async cancelledAt(listingId: string, buyerId: string): Promise<Date | null> {
    const [row] = await this.sql<Array<{ cancelled_at: Date | null }>>`
      SELECT cancelled_at FROM market.subscription_state
       WHERE listing_id = ${listingId} AND buyer_id = ${buyerId}
    `;
    return row?.cancelled_at ?? null;
  }

  private async maxAccessUntil(listingId: string, buyerId: string): Promise<Date | null> {
    const [row] = await this.sql<Array<{ until: Date | null }>>`
      SELECT max(access_until) AS until
        FROM market.purchases
       WHERE listing_id = ${listingId}
         AND buyer_id = ${buyerId}
         AND status IN ('settled', 'held', 'released')
         AND access_until IS NOT NULL
    `;
    return row?.until ?? null;
  }

  private async resumePostedPurchase(input: { buyerId: string; listingId: string; purchaseId: string }): Promise<PurchaseRecord | null> {
    const [row] = await this.sql<PurchaseRow[]>`SELECT * FROM market.purchases WHERE id = ${input.purchaseId}`;
    if (!row) return null;
    const existing = toPurchase(row);
    if (existing.buyerId !== input.buyerId || existing.listingId !== input.listingId) return null;
    if (existing.status === 'rejected') return null;

    const listing = await this.getListing(existing.listingId);
    if (!listing) return null;

    if (existing.status === 'settled' || existing.status === 'held' || existing.status === 'released' || existing.status === 'refunded') {
      return this.ensureSubscriptionAccess(existing, listing);
    }
    if (existing.status !== 'pending') return null;
    if (existing.flow === 'hold') {
      const held = await this.held.resumePostedHold(existing);
      return held ? this.ensureSubscriptionAccess(held, listing) : null;
    }

    const posted = await this.postedMarketPurchase(existing);
    if (!posted) return null;

    const snapshotPrice = this.positiveDecimalPrice(existing.price);
    await this.notifyMarketAffiliateAccrue(existing, snapshotPrice, existing.commissionBps);
    await this.notifyMarketAffiliatePayout(existing, snapshotPrice, existing.commissionBps);

    const settledAtIso = this.now().toISOString();
    const settledRows = await this.sql<PurchaseRow[]>`
      UPDATE market.purchases
         SET status = 'settled',
             ledger_tx_id = ${posted.id},
             settled_at = ${settledAtIso}::timestamptz,
             rejection_code = NULL
       WHERE id = ${existing.id}
         AND status = 'pending'
      RETURNING *
    `;
    const settled = settledRows[0];
    if (settled) return this.ensureSubscriptionAccess(toPurchase(settled), listing);

    const [reload] = await this.sql<PurchaseRow[]>`SELECT * FROM market.purchases WHERE id = ${existing.id}`;
    if (reload?.status === 'settled') return this.ensureSubscriptionAccess(toPurchase(reload), listing);
    if (reload?.status === 'rejected') {
      throw new MarketError(reload.rejection_code ?? 'Purchase previously rejected', 'market.purchase_conflict');
    }
    throw new MarketError('Purchase settle returned no row', 'market.purchase_not_written');
  }

  private async postedMarketPurchase(purchase: PurchaseRecord): Promise<{ id: string } | null> {
    let tx: LedgerTx | null;
    try {
      tx = await this.ledger.getTxByKey(`market.purchase:${purchase.id.trim()}`);
    } catch {
      return null;
    }
    if (!tx) return null;
    await this.requireMatchingReceipt(
      tx,
      marketPost(saleCall(purchase, this.positiveDecimalPrice(purchase.price), purchase.commissionBps)),
    );
    return { id: tx.id };
  }

  private requireMatchingReceipt(tx: LedgerTx, request: PostRequest): Promise<void> {
    return requireMatchingReceipt(this.ledger, tx, request);
  }

  private positiveDecimalPrice(price: string): Amount {
    let amount: Amount;
    try {
      amount = parseAmount(price);
    } catch (err) {
      if (err instanceof MoneyError) {
        throw new MarketError('Purchase price must be a positive decimal string', 'market.listing_invalid_price');
      }
      throw err;
    }
    if (amount <= 0n) {
      throw new MarketError('Purchase price must be positive', 'market.listing_invalid_price');
    }
    return amount;
  }

  private async stampMissingSubscriptionAccess(listing: ListingRecord, buyerId: string): Promise<void> {
    if (listing.offerType !== 'subscription') return;
    const rows = await this.sql<PurchaseRow[]>`
      SELECT * FROM market.purchases
       WHERE listing_id = ${listing.id}
         AND buyer_id = ${buyerId}
         AND status IN ('settled', 'held', 'released')
         AND ledger_tx_id IS NOT NULL
         AND access_until IS NULL
         AND period_seconds IS NOT NULL
         AND period_seconds > 0
       ORDER BY COALESCE(hold_posted_at, settled_at) ASC, id ASC
    `;
    for (const row of rows) {
      await this.ensureSubscriptionAccess(toPurchase(row), listing);
    }
  }

  private async ensureSubscriptionAccess(purchase: PurchaseRecord, listing: ListingRecord): Promise<PurchaseRecord> {
    if (listing.offerType !== 'subscription') return purchase;
    if (!isPaid(purchase.status) || purchase.ledgerTxId == null) return purchase;
    if (purchase.accessUntil) return purchase;
    if (this.paidPeriodSeconds(purchase) == null) return purchase;
    return transaction(
      this.sql,
      async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${listing.id}), hashtext(${purchase.buyerId}))`;
        const [current] = await tx<PurchaseRow[]>`SELECT * FROM market.purchases WHERE id = ${purchase.id}`;
        if (!current) return purchase;
        const snap = toPurchase(current);
        if (!isPaid(snap.status) || snap.ledgerTxId == null) return snap;
        if (snap.accessUntil) return snap;
        const period = this.paidPeriodSeconds(snap);
        if (period == null) return snap;
        const paidAt = current.hold_posted_at ?? current.settled_at;
        const now = paidAt ? new Date(paidAt) : this.now();
        const previous = await this.maxAccessUntilExcluding(tx, listing.id, purchase.buyerId, purchase.id);
        const base = previous && previous > now ? previous : now;
        const untilIso = addSeconds(base, period).toISOString();
        const updated = await tx<PurchaseRow[]>`
          UPDATE market.purchases
             SET access_until = ${untilIso}::timestamptz
           WHERE id = ${purchase.id}
             AND status IN ('settled', 'held', 'released')
             AND ledger_tx_id IS NOT NULL
             AND access_until IS NULL
          RETURNING *
        `;
        const row = updated[0];
        if (row) return toPurchase(row);
        const [reload] = await tx<PurchaseRow[]>`SELECT * FROM market.purchases WHERE id = ${purchase.id}`;
        return reload ? toPurchase(reload) : purchase;
      },
      { isolation: 'read committed' },
    );
  }

  private async maxAccessUntilExcluding(
    sql: Queryable,
    listingId: string,
    buyerId: string,
    exceptPurchaseId: string,
  ): Promise<Date | null> {
    const [row] = await sql<Array<{ until: Date | null }>>`
      SELECT max(access_until) AS until
        FROM market.purchases
       WHERE listing_id = ${listingId}
         AND buyer_id = ${buyerId}
         AND status IN ('settled', 'held', 'released')
         AND access_until IS NOT NULL
         AND id <> ${exceptPurchaseId}
    `;
    return row?.until ?? null;
  }

  private async requireOwnedListing(userId: string, listingId: string): Promise<ListingRecord> {
    const listing = await this.getListing(listingId);
    if (!listing) throw new MarketError('No listing with that id', 'market.listing_not_found');
    const mine = await this.vendors.myVendor(userId);
    if (!mine || mine.id !== listing.vendorId) {
      throw new MarketError('That listing is not yours', 'market.listing_not_owned');
    }
    return listing;
  }

  private async listingHoldsLiveSlot(listingId: string, vendorId: string): Promise<boolean> {
    const rows = await this.sql<Array<{ id: string }>>`
      SELECT id FROM market.vendor_slots
       WHERE vendor_id = ${vendorId}
         AND ref = ${listingId}
         AND released_at IS NULL
       LIMIT 1
    `;
    return rows.length > 0;
  }

  private async assertListingSellable(listing: ListingRecord): Promise<void> {
    const eligibility = await this.vendors.listingEligibility({ vendorId: listing.vendorId });
    if (!eligibility.listed) {
      throw new MarketError(eligibility.reason ?? 'Vendor is not eligible to sell', eligibility.code ?? 'market.vendor_not_approved');
    }
    if (!(await this.listingHoldsLiveSlot(listing.id, listing.vendorId))) {
      throw new MarketError(
        'This listing has no live slot — it cannot be sold until the vendor reclaims one',
        'market.listing_slot_missing',
      );
    }
    const entitled = await this.vendors.entitledListingRefs(listing.vendorId);

    const [current] = SellableStateRow.array().parse(
      await this.sql`
        SELECT
          l.status AS listing_status,
          v.status AS vendor_status,
          EXISTS (
            SELECT 1 FROM market.vendor_slots s
             WHERE s.vendor_id = l.vendor_id
               AND s.released_at IS NULL
          ) AS vendor_has_slot,
          EXISTS (
            SELECT 1 FROM market.vendor_slots s
             WHERE s.vendor_id = l.vendor_id
               AND s.ref = ${listing.id}
               AND s.released_at IS NULL
          ) AS listing_has_slot
        FROM market.listings l
        LEFT JOIN market.vendors v ON v.id = l.vendor_id
        WHERE l.id = ${listing.id}
          AND l.vendor_id = ${listing.vendorId}
      `,
    );
    if (current?.listing_status === 'taken_down') {
      throw new MarketError(MARKET_LISTING_TAKEN_DOWN, MARKET_LISTING_TAKEN_DOWN);
    }
    if (!current || current.listing_status !== 'active') {
      throw new MarketError('No active listing with that id', 'market.listing_not_found');
    }
    if (!current.vendor_status) {
      throw new MarketError('No vendor application for that id.', 'market.vendor_not_found');
    }
    if (current.vendor_status !== 'approved') {
      throw new MarketError('Only an approved vendor can be listed.', 'market.vendor_not_approved');
    }
    if (!current.vendor_has_slot) {
      throw new MarketError('An approved vendor is listed once they hold a listing slot. Claim one.', 'market.slot_required');
    }
    if (!current.listing_has_slot) {
      throw new MarketError(
        'This listing has no live slot — it cannot be sold until the vendor reclaims one',
        'market.listing_slot_missing',
      );
    }
    if (!entitled.has(listing.id)) {
      if (entitled.size === 0) {
        throw new MarketError('Your stake no longer covers a listing slot. Stake IFC to be listed again.', 'market.stake_required');
      }
      throw new MarketError(
        'This listing is outside the vendor stake quota — only the oldest live slots remain sellable',
        'market.listing_over_capacity',
      );
    }
  }

  private async claimPurchase(input: {
    purchaseId: string;
    listingId: string;
    buyerId: string;
    price: string;
    commissionBps: number;
    flow: 'pay' | 'hold';
    refundWindowSeconds: number | null;
  }): Promise<PurchaseRecord> {
    try {
      const inserted = await this.sql<PurchaseRow[]>`
        INSERT INTO market.purchases (
          id, listing_id, buyer_id, vendor_id, vendor_user_id,
          asset_id, price, commission_bps, period_seconds, status,
          flow, refund_window_seconds
        )
        SELECT
          ${input.purchaseId},
          l.id,
          ${input.buyerId},
          l.vendor_id,
          v.user_id,
          l.asset_id,
          ${input.price}::numeric,
          ${input.commissionBps},
          l.period_seconds,
          'pending',
          ${input.flow},
          ${input.refundWindowSeconds}
        FROM market.listings l
        JOIN market.vendors v ON v.id = l.vendor_id
        WHERE l.id = ${input.listingId}
        RETURNING *
      `;
      const row = inserted[0];
      if (!row) throw new MarketError('Purchase claim returned no row', 'market.purchase_not_written');
      return toPurchase(row);
    } catch (err) {
      const existing = await this.sql<PurchaseRow[]>`
        SELECT * FROM market.purchases WHERE id = ${input.purchaseId}
      `;
      if (existing.length === 0) throw err;
      const row = existing[0]!;
      const [live] = await this.sql<Array<{ vendor_id: string; user_id: string; asset_id: string }>>`
        SELECT l.vendor_id, v.user_id, l.asset_id
          FROM market.listings l
          JOIN market.vendors v ON v.id = l.vendor_id
         WHERE l.id = ${input.listingId}
      `;
      const termsMatch =
        live !== undefined &&
        row.listing_id === input.listingId &&
        row.buyer_id === input.buyerId &&
        row.vendor_id === live.vendor_id &&
        row.vendor_user_id === live.user_id &&
        row.asset_id === live.asset_id &&
        purchasePriceTermsMatch(row.price, input.price);
      if (!termsMatch) {
        throw new MarketError(`Purchase id ${input.purchaseId} was already used with different terms`, 'market.purchase_conflict');
      }
      return toPurchase(row);
    }
  }

  private async catalogueRowVisible(row: ListingRow): Promise<boolean> {
    try {
      const elig = await this.vendors.listingEligibility({ vendorId: row.vendor_id });
      if (!elig.listed) return false;
      if (!(await this.listingHoldsLiveSlot(row.id, row.vendor_id))) return false;
      const entitled = await this.vendors.entitledListingRefs(row.vendor_id);
      return entitled.has(row.id);
    } catch (err) {
      if (err instanceof MarketError && err.code === 'market.stake_unavailable') return false;
      throw err;
    }
  }

  private catalogueBatch(
    sort: ListingSort,
    cursor: ListingCursor | null,
    offerType: string | null,
    assetId: string | null,
    needle: string | null,
  ): Promise<ListingRow[]> {
    const createdUs = sort === 'newest' ? (cursor?.createdAt ?? null) : null;
    const price = sort === 'priceAsc' || sort === 'priceDesc' ? (cursor?.price ?? null) : null;
    const title = sort === 'title' ? (cursor?.title ?? null) : null;
    const id = cursor?.id ?? null;
    const where = this.sql`
      l.status = 'active'
      AND (
        l.offer_type = 'one_time'
        OR (l.offer_type = 'subscription' AND l.period_seconds IS NOT NULL)
      )
      AND (${offerType}::text IS NULL OR l.offer_type = ${offerType})
      AND (${assetId}::text IS NULL OR l.asset_id = ${assetId})
      AND (${needle}::text IS NULL OR strpos(lower(l.title), ${needle}) > 0)
    `;
    const count = this.sql`
      (
        SELECT count(*)::text FROM market.listings c
         WHERE c.vendor_id = l.vendor_id AND c.status = 'active'
      ) AS vendor_listing_count,
      floor(extract(epoch FROM l.created_at) * 1000000)::text AS created_us
    `;
    if (sort === 'newest') {
      return this.sql<ListingRow[]>`
        SELECT l.*, ${count}
          FROM market.listings l
         WHERE ${where}
           AND (
             ${createdUs}::numeric IS NULL
             OR (floor(extract(epoch FROM l.created_at) * 1000000), l.id) < (${createdUs}::numeric, ${id}::uuid)
           )
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT ${CATALOGUE_BATCH}
      `;
    }
    if (sort === 'priceAsc') {
      return this.sql<ListingRow[]>`
        SELECT l.*, ${count}
          FROM market.listings l
         WHERE ${where}
           AND (
             ${price}::numeric IS NULL
             OR (l.price, l.id) > (${price}::numeric, ${id}::uuid)
           )
         ORDER BY l.price ASC, l.id ASC
         LIMIT ${CATALOGUE_BATCH}
      `;
    }
    if (sort === 'priceDesc') {
      return this.sql<ListingRow[]>`
        SELECT l.*, ${count}
          FROM market.listings l
         WHERE ${where}
           AND (
             ${price}::numeric IS NULL
             OR (l.price, l.id) < (${price}::numeric, ${id}::uuid)
           )
         ORDER BY l.price DESC, l.id DESC
         LIMIT ${CATALOGUE_BATCH}
      `;
    }
    return this.sql<ListingRow[]>`
      SELECT l.*, ${count}
        FROM market.listings l
       WHERE ${where}
         AND (
           ${title}::text IS NULL
           OR (l.title, l.id) > (${title}, ${id}::uuid)
         )
       ORDER BY l.title ASC, l.id ASC
       LIMIT ${CATALOGUE_BATCH}
    `;
  }
}

interface ListingCursor {
  sort: ListingSort;
  id: string;
  createdAt?: string;
  price?: string;
  title?: string;
}

function toPublicListing(row: ListingRow): PublicListingRecord {
  const count = Number(row.vendor_listing_count);
  if (!Number.isInteger(count) || count < 0) {
    throw new MarketError('market.vendor_listing_count_unreadable', 'market.vendor_listing_count_unreadable');
  }
  return { ...toListing(row), reviewState: listingReviewState(row.status, 'approved'), reviewReason: null, vendorListingCount: count };
}

function resolveListingSort(sort: string | undefined): ListingSort {
  if (sort === undefined || sort.trim() === '') {
    throw new MarketError(MARKET_LISTINGS_SORT_UNSET, MARKET_LISTINGS_SORT_UNSET);
  }
  if ((LISTING_SORTS as readonly string[]).includes(sort)) return sort as ListingSort;
  throw new MarketError(MARKET_LISTINGS_SORT_UNKNOWN, MARKET_LISTINGS_SORT_UNKNOWN);
}

function cursorFromRow(sort: ListingSort, row: ListingRow): ListingCursor {
  if (sort === 'newest') {
    if (!row.created_us) throw new MarketError(MARKET_LISTINGS_CURSOR_INVALID, MARKET_LISTINGS_CURSOR_INVALID);
    return { sort, id: row.id, createdAt: row.created_us };
  }
  if (sort === 'title') return { sort, id: row.id, title: row.title };
  return { sort, id: row.id, price: decimalPriceFromDriver(row.price) };
}

function encodeListingCursor(cursor: ListingCursor): string {
  return Buffer.from(JSON.stringify({ v: 1, ...cursor }), 'utf8').toString('base64url');
}

function decodeListingCursor(cursor: string | undefined, sort: ListingSort): ListingCursor | null {
  if (cursor === undefined || cursor.trim() === '') return null;
  try {
    const raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      v?: unknown;
      sort?: unknown;
      id?: unknown;
      createdAt?: unknown;
      price?: unknown;
      title?: unknown;
    };
    if (raw.v !== 1 || raw.sort !== sort || typeof raw.id !== 'string') {
      throw new MarketError(MARKET_LISTINGS_CURSOR_INVALID, MARKET_LISTINGS_CURSOR_INVALID);
    }
    if (sort === 'newest' && typeof raw.createdAt === 'string') return { sort, id: raw.id, createdAt: raw.createdAt };
    if (sort === 'title' && typeof raw.title === 'string') return { sort, id: raw.id, title: raw.title };
    if ((sort === 'priceAsc' || sort === 'priceDesc') && typeof raw.price === 'string') {
      return { sort, id: raw.id, price: raw.price };
    }
    throw new MarketError(MARKET_LISTINGS_CURSOR_INVALID, MARKET_LISTINGS_CURSOR_INVALID);
  } catch (err) {
    if (err instanceof MarketError) throw err;
    throw new MarketError(MARKET_LISTINGS_CURSOR_INVALID, MARKET_LISTINGS_CURSOR_INVALID);
  }
}

function requireEarningsWindow(from: string | undefined, to: string | undefined): { from: Date; to: Date } {
  const start = from && from.trim() ? new Date(from) : null;
  const end = to && to.trim() ? new Date(to) : null;
  if (!start || !end || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end.getTime() < start.getTime()) {
    throw new MarketError(MARKET_EARNINGS_WINDOW_UNSET, MARKET_EARNINGS_WINDOW_UNSET);
  }
  return { from: start, to: end };
}

function assertTakedownApproval(row: ActionApproval, listingId: string, payloadHash: string): void {
  const approver = row.approverId?.trim() ?? '';
  const requester = row.requesterId.trim();
  if (
    row.status !== 'CONSUMED' ||
    row.actionType !== 'market.takedown' ||
    row.targetService !== 'svc-market' ||
    row.targetId !== listingId ||
    row.payloadHash !== payloadHash ||
    !approver ||
    approver.toLowerCase() === requester.toLowerCase()
  ) {
    throw new MarketError(MARKET_TAKEDOWN_APPROVAL_MISMATCH, MARKET_TAKEDOWN_APPROVAL_MISMATCH);
  }
}
