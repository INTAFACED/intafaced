import type { Sql } from 'postgres';
import { z } from 'zod';
import type { ActionApproval } from '@intafaced/contracts';
import type { ListingReviewQueueState, MarketListingReviewAudit, MarketListingReviewEntry } from '@intafaced/contracts/market-procedures';
import { transaction } from '@intafaced/db';
import { marketActionPayloadHash, readApprovalIds, type ActionApprovalConsumer } from '../action-approval-consume.js';
import { MarketError } from '../vendor-service.js';
import { decimalPriceFromDriver } from './commerce-price.js';

/**
 * The founders' listing review (MC-market-03, J-more-catalogue-04). A seller submits a listing (`submitStrategyListing`);
 * it is written `in_review`, holds its slot and is on no public list. Two founders decide it: one asks at identity for a
 * `market.listing.review` approval bound to the listing, its round, the decision and the reason, a different operator
 * approves it there, and the decision runs here once. Approve makes the listing `active` (public); reject makes it
 * `rejected` with the reason its seller reads, and gives the slot back. A takedown afterwards is `takedownListing`.
 *
 * The review criteria are the owner's (`MARKET_LISTING_REVIEW_CRITERIA`). Blank, the queue shows them as unset and every
 * decision refuses `market.review_criteria_unset` before an approval is spent: the queue waits. Nothing here ranks or
 * admits a listing by returns, and nothing here moves money.
 */

export const MARKET_REVIEW_CRITERIA_UNSET = 'market.review_criteria_unset' as const;
export const MARKET_LISTING_NOT_IN_REVIEW = 'market.listing_not_in_review' as const;
export const MARKET_LISTING_REVIEW_REASON_SHORT = 'market.listing_review_reason_short' as const;
export const MARKET_LISTING_REVIEW_APPROVAL_MISMATCH = 'market.listing_review_approval_mismatch' as const;
/** The identity action type a listing review decision is approved under. */
export const LISTING_REVIEW_ACTION = 'market.listing.review' as const;

export type ListingReviewDecision = 'approved' | 'rejected';

/** A queue row as this service builds it; the record's output schema brands the asset id on the wire. */
export type ListingReviewEntry = Omit<MarketListingReviewEntry, 'assetId'> & { assetId: string };

export interface ListingReviewDecided {
  listingId: string;
  round: number;
  decision: ListingReviewDecision;
  reason: string;
  actorId: string;
  approverId: string;
  decidedAt: string;
  status: 'active' | 'rejected';
}

/** The owner's criteria from their setting: items separated by `|`, each trimmed; blank is null, never a default list. */
export function reviewCriteriaFromEnv(raw: string | undefined): readonly string[] | null {
  const items = (raw ?? '')
    .split('|')
    .map((item) => item.trim())
    .filter((item) => item !== '');
  return items.length === 0 ? null : Object.freeze(items);
}

/** What a decision's approval is bound to. The round is part of it, so one approval cannot decide a resubmission. */
export function listingReviewPayloadHash(input: { listingId: string; round: number; decision: ListingReviewDecision; reason: string }) {
  return marketActionPayloadHash(LISTING_REVIEW_ACTION, {
    listingId: input.listingId,
    round: String(input.round),
    decision: input.decision,
    reason: input.reason,
  });
}

/** The business key of a listing's decision in one round: a decision delivered twice is one row. */
export const listingReviewKey = (listingId: string, round: number) => `market:review:${listingId}:${round}`;

/** Each queue state and the listing status it reads, in both directions. */
const STATUS_OF = {
  in_review: 'in_review',
  approved: 'active',
  rejected: 'rejected',
  taken_down: 'taken_down',
} as const satisfies Record<ListingReviewQueueState, string>;
const STATE_OF: Readonly<Record<string, ListingReviewQueueState>> = {
  in_review: 'in_review',
  active: 'approved',
  rejected: 'rejected',
  taken_down: 'taken_down',
};

const QueueRow = z.object({
  id: z.string(),
  vendor_id: z.string(),
  title: z.string(),
  description: z.string(),
  offer_type: z.enum(['one_time', 'subscription']),
  asset_id: z.string(),
  price: z.string(),
  period_seconds: z.union([z.number(), z.string()]).nullable(),
  status: z.enum(['in_review', 'rejected', 'active', 'archived', 'taken_down']),
  review_round: z.number().int(),
  review_submitted_at: z.date(),
  taken_down_reason: z.string().nullable(),
  taken_down_actor_id: z.string().nullable(),
  taken_down_at: z.date().nullable(),
  seller_user_id: z.string(),
  seller_display_name: z.string(),
});
type QueueRow = z.infer<typeof QueueRow>;

const DecisionRow = z.object({
  listing_id: z.string(),
  round: z.number().int(),
  decision: z.enum(['approved', 'rejected']),
  reason: z.string(),
  actor_id: z.string(),
  approver_id: z.string(),
  decided_at: z.date(),
});
type DecisionRow = z.infer<typeof DecisionRow>;

const LockedListing = z.object({ status: z.string(), review_round: z.number().int(), vendor_id: z.string() });

const decided = (row: DecisionRow): ListingReviewDecided => ({
  listingId: row.listing_id,
  round: row.round,
  decision: row.decision,
  reason: row.reason,
  actorId: row.actor_id,
  approverId: row.approver_id,
  decidedAt: row.decided_at.toISOString(),
  status: row.decision === 'approved' ? 'active' : 'rejected',
});

export class ListingReviewService {
  constructor(
    private readonly sql: Sql,
    private readonly approvals: ActionApprovalConsumer,
    private readonly config: { criteria: readonly string[] | null },
  ) {}

  /** Submitted listings in one review state, oldest submission first, with seller, terms and audit, beside the criteria. */
  async queue(input: { state: ListingReviewQueueState; limit: number }): Promise<{
    criteria: string[] | null;
    entries: ListingReviewEntry[];
  }> {
    const rows = QueueRow.array().parse(
      await this.sql`
      SELECT l.id, l.vendor_id, l.title, l.description, l.offer_type, l.asset_id, l.price::text AS price,
             l.period_seconds, l.status, l.review_round, l.review_submitted_at,
             l.taken_down_reason, l.taken_down_actor_id, l.taken_down_at,
             v.user_id AS seller_user_id, v.display_name AS seller_display_name
        FROM market.listings l
        JOIN market.vendors v ON v.id = l.vendor_id
       WHERE l.status = ${STATUS_OF[input.state]}
         AND l.review_submitted_at IS NOT NULL
       ORDER BY l.review_submitted_at ASC, l.id ASC
       LIMIT ${input.limit}
    `,
    );
    const ids = rows.map((row) => row.id);
    const decisions =
      ids.length === 0
        ? []
        : DecisionRow.array().parse(
            await this.sql`
              SELECT listing_id, round, decision, reason, actor_id, approver_id, decided_at
                FROM market.listing_review_decisions
               WHERE listing_id = ANY(${ids}::uuid[])
               ORDER BY decided_at ASC, round ASC
            `,
          );
    return {
      criteria: this.config.criteria ? [...this.config.criteria] : null,
      entries: rows.map((row) => toEntry(row, decisions)),
    };
  }

  /**
   * Run one founders' decision. Refusals come before the approval is spent: a short reason, an unknown listing, a listing
   * not in review at this round, and a blank criteria setting. A decision already recorded for this round is returned as
   * stored when it is the same decision and reason, and refused otherwise.
   */
  async decide(input: {
    actorId: string;
    listingId: string;
    round: number;
    decision: ListingReviewDecision;
    reason: string;
    approvalId?: string | null;
    operationId?: string | null;
  }): Promise<ListingReviewDecided> {
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 10 || reason.length > 2000) {
      throw new MarketError(MARKET_LISTING_REVIEW_REASON_SHORT, MARKET_LISTING_REVIEW_REASON_SHORT);
    }
    const key = listingReviewKey(input.listingId, input.round);
    const [prior] = DecisionRow.array().parse(
      await this.sql`
        SELECT listing_id, round, decision, reason, actor_id, approver_id, decided_at
          FROM market.listing_review_decisions WHERE business_key = ${key}
      `,
    );
    if (prior) {
      if (prior.decision === input.decision && prior.reason === reason) return decided(prior);
      throw new MarketError(MARKET_LISTING_NOT_IN_REVIEW, MARKET_LISTING_NOT_IN_REVIEW);
    }
    const [listing] = LockedListing.array().parse(
      await this.sql`SELECT status, review_round, vendor_id FROM market.listings WHERE id = ${input.listingId}`,
    );
    if (!listing) throw new MarketError('No listing with that id', 'market.listing_not_found');
    if (listing.status !== 'in_review' || listing.review_round !== input.round) {
      throw new MarketError(MARKET_LISTING_NOT_IN_REVIEW, MARKET_LISTING_NOT_IN_REVIEW);
    }
    const criteria = this.config.criteria;
    if (criteria === null) throw new MarketError(MARKET_REVIEW_CRITERIA_UNSET, MARKET_REVIEW_CRITERIA_UNSET);

    const ids = readApprovalIds(input);
    const payloadHash = listingReviewPayloadHash({ listingId: input.listingId, round: input.round, decision: input.decision, reason });
    const consumed = await this.approvals.consume({
      approvalId: ids.approvalId,
      operationId: ids.operationId,
      payloadHash,
      targetService: 'svc-market',
      targetId: input.listingId,
      expectedVersion: '1',
    });
    const approverId = assertReviewApproval(consumed, input.listingId, payloadHash);

    return transaction(this.sql, async (tx) => {
      const [locked] = LockedListing.array().parse(
        await tx`SELECT status, review_round, vendor_id FROM market.listings WHERE id = ${input.listingId} FOR UPDATE`,
      );
      if (!locked || locked.status !== 'in_review' || locked.review_round !== input.round) {
        throw new MarketError(MARKET_LISTING_NOT_IN_REVIEW, MARKET_LISTING_NOT_IN_REVIEW);
      }
      const status = input.decision === 'approved' ? 'active' : 'rejected';
      await tx`
        UPDATE market.listings
           SET status = ${status},
               review_reason = ${input.decision === 'rejected' ? reason : null},
               updated_at = now()
         WHERE id = ${input.listingId}
      `;
      if (input.decision === 'rejected') {
        // A refused listing gives its slot back, as a takedown does.
        await tx`
          UPDATE market.vendor_slots
             SET released_at = now()
           WHERE vendor_id = ${locked.vendor_id}
             AND ref = ${input.listingId}
             AND released_at IS NULL
        `;
      }
      const [row] = DecisionRow.array().parse(
        await tx`
        INSERT INTO market.listing_review_decisions (
          business_key, listing_id, round, decision, reason, actor_id, requester_id, approver_id, approval_id, criteria
        ) VALUES (
          ${key}, ${input.listingId}, ${input.round}, ${input.decision}, ${reason}, ${input.actorId},
          ${consumed.requesterId}, ${approverId}, ${ids.approvalId}, ${tx.json([...criteria])}
        )
        RETURNING listing_id, round, decision, reason, actor_id, approver_id, decided_at
      `,
      );
      if (!row) throw new MarketError('market.listing_review_not_written', 'market.listing_review_not_written');
      return decided(row);
    });
  }
}

function toEntry(row: QueueRow, decisions: DecisionRow[]): ListingReviewEntry {
  const audit: MarketListingReviewAudit[] = decisions
    .filter((d) => d.listing_id === row.id)
    .map((d) => ({
      action: d.decision,
      round: d.round,
      reason: d.reason,
      actorId: d.actor_id,
      approverId: d.approver_id,
      at: d.decided_at.toISOString(),
    }));
  if (row.status === 'taken_down' && row.taken_down_reason && row.taken_down_actor_id && row.taken_down_at) {
    audit.push({
      action: 'taken_down',
      round: null,
      reason: row.taken_down_reason,
      actorId: row.taken_down_actor_id,
      approverId: null,
      at: row.taken_down_at.toISOString(),
    });
  }
  const state = STATE_OF[row.status];
  if (!state) throw new MarketError('market.listing_review_state_unreadable', 'market.listing_review_state_unreadable');
  return {
    listingId: row.id,
    title: row.title,
    description: row.description,
    offerType: row.offer_type,
    assetId: row.asset_id,
    price: decimalPriceFromDriver(row.price),
    periodSeconds: row.period_seconds == null || row.period_seconds === '' ? null : Number(row.period_seconds),
    status: row.status,
    state,
    round: row.review_round,
    seller: { vendorId: row.vendor_id, userId: row.seller_user_id, displayName: row.seller_display_name },
    submittedAt: row.review_submitted_at.toISOString(),
    audit,
  };
}

/** Two different operators approved exactly this decision at identity, and it is spent; returns the approver. */
function assertReviewApproval(row: ActionApproval, listingId: string, payloadHash: string): string {
  const approver = row.approverId?.trim() ?? '';
  const requester = row.requesterId.trim();
  if (
    row.status !== 'CONSUMED' ||
    row.actionType !== LISTING_REVIEW_ACTION ||
    row.targetService !== 'svc-market' ||
    row.targetId !== listingId ||
    row.payloadHash !== payloadHash ||
    !approver ||
    approver.toLowerCase() === requester.toLowerCase()
  ) {
    throw new MarketError(MARKET_LISTING_REVIEW_APPROVAL_MISMATCH, MARKET_LISTING_REVIEW_APPROVAL_MISMATCH);
  }
  return approver;
}
