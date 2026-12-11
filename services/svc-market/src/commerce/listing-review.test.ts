import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MARKET_OPS_SCOPE, VendorService } from '../vendor-service.js';
import type { SlotEntitlementSource, VendorEntitlement } from '../stake-source.js';
import { marketLedgerOver } from '../ledger-client.js';
import type { ActionApprovalConsumer } from '../action-approval-consume.js';
import { submitStrategyListing } from '../strategy/strategy-listing.js';
import { CommerceService } from './commerce-service.js';
import { ListingReviewService, listingReviewPayloadHash, reviewCriteriaFromEnv } from './listing-review.js';

/**
 * J-more-catalogue-04 at svc-market's own layer: the founders' listing review queue and its two-founder decisions,
 * against a real Postgres with every migration applied. Identity's approval is the one fake: it answers a consume as the
 * approval two named operators made, so each test says who asked and who approved. PG-hard like commerce.test.ts: no
 * skip; CI sets TEST_DATABASE_URL, locally Testcontainers starts one.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SELLER = '11111111-1111-4111-8111-111111111111';
const OTHER_SELLER = '22222222-2222-4222-8222-222222222222';
const VETTER = '33333333-3333-4333-8333-333333333333';
const FOUNDER_A = '44444444-4444-4444-8444-444444444444';
const FOUNDER_B = '55555555-5555-4555-8555-555555555555';
const CRITERIA = ['TEST the description says every figure is simulated', 'TEST no claim of a guaranteed return'];
const APPROVE = 'TEST meets both review criteria';
const REJECT = 'TEST the description promises a guaranteed return';
const TAKEDOWN = 'TEST the seller changed the strategy after approval';

class FixedEntitlement implements SlotEntitlementSource {
  async entitlementOf(): Promise<VendorEntitlement> {
    return { tierName: 'Operator', vendorSlots: 3 };
  }
}

/** Identity's answer to a consume: the approval `requesterId` asked for and `approverId` approved, now spent. */
function identity(people: { requesterId: string; approverId: string | null }, actionType = 'market.listing.review') {
  const calls: ActionApprovalConsumeInput[] = [];
  const consumer: ActionApprovalConsumer = {
    async consume(input) {
      calls.push(input);
      return {
        ...input,
        actionType,
        requesterId: people.requesterId,
        approverId: people.approverId,
        policyVersion: 'v1',
        createdAt: '2026-12-11T12:00:00.000Z',
        expiresAt: '2026-12-11T12:10:00.000Z',
        status: 'CONSUMED',
      } as ActionApproval;
    },
  };
  return { consumer, calls };
}

const twoFounders = () => identity({ requesterId: FOUNDER_A, approverId: FOUNDER_B });
const ids = { approvalId: 'approval-1', operationId: 'operation-1' };

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_review_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('J-more-catalogue-04: the founders listing review', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let vendors: VendorService;
  let commerce: CommerceService;

  async function approvedSeller(userId: string, displayName: string): Promise<string> {
    const v = await vendors.applyAsVendor({ userId, displayName, description: 'TEST seller' });
    await vendors.vet({ vendorId: v.id, decision: 'approved', reason: 'TEST seller', actorId: VETTER, actorScope: MARKET_OPS_SCOPE });
    return v.id;
  }

  const submit = (userId: string, title: string) =>
    submitStrategyListing(commerce, {
      userId,
      title,
      description: 'TEST strategy; every figure is a historical simulation.',
      assetId: 'USDT',
      price: '10',
      periodSeconds: 2_592_000,
    });

  const review = (consumer: ActionApprovalConsumer, criteria: readonly string[] | null = CRITERIA) =>
    new ListingReviewService(sql, consumer, { criteria });

  const publicIds = async () => (await commerce.publicListings({ limit: 50 })).map((row) => row.id);
  const decisionCount = async (listingId: string) =>
    Number(
      (await sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM market.listing_review_decisions WHERE listing_id = ${listingId}`)[0]
        ?.n,
    );
  const statusOf = async (listingId: string) => (await commerce.getListing(listingId))?.status;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'market', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE market.listing_review_decisions, market.listing_takedowns, market.subscription_state, market.purchases,
               market.listings, market.vendor_slots, market.vendor_status_events, market.vendors
      RESTART IDENTITY CASCADE
    `;
    vendors = new VendorService(sql, new FixedEntitlement());
    commerce = new CommerceService(sql, vendors, marketLedgerOver(new MemoryLedger()), { commissionBps: 100 });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('J-more-catalogue-04 #1 the queue lists applied listings oldest first with seller, terms and the criteria; blank criteria shows it waiting and refuses every decision', async () => {
    const vendorId = await approvedSeller(SELLER, 'TEST seller one');
    const first = await submit(SELLER, 'TEST first');
    const second = await submit(SELLER, 'TEST second');
    expect(first).toMatchObject({ status: 'in_review', reviewState: 'in_review', reviewReason: null });
    // Applied listings are on no public list.
    expect(await publicIds()).toEqual([]);

    const queue = await review(twoFounders().consumer).queue({ state: 'in_review', limit: 50 });
    expect(queue.criteria).toEqual(CRITERIA);
    expect(queue.entries.map((e) => e.listingId)).toEqual([first.id, second.id]);
    expect(queue.entries[0]).toMatchObject({
      title: 'TEST first',
      offerType: 'subscription',
      assetId: 'USDT',
      price: '10',
      periodSeconds: 2_592_000,
      status: 'in_review',
      state: 'in_review',
      round: 1,
      seller: { vendorId, userId: SELLER, displayName: 'TEST seller one' },
      audit: [],
    });

    // Blank criteria: the queue still lists, says the criteria are unset, and no decision is taken; no approval is spent.
    const { consumer, calls } = twoFounders();
    const waiting = review(consumer, null);
    const blank = await waiting.queue({ state: 'in_review', limit: 50 });
    expect(blank.criteria).toBeNull();
    expect(blank.entries).toHaveLength(2);
    for (const decision of ['approved', 'rejected'] as const) {
      await expect(
        waiting.decide({ actorId: FOUNDER_A, listingId: first.id, round: 1, decision, reason: APPROVE, ...ids }),
      ).rejects.toMatchObject({ code: 'market.review_criteria_unset' });
    }
    expect(calls).toHaveLength(0);
    expect(await statusOf(first.id)).toBe('in_review');
    expect(await decisionCount(first.id)).toBe(0);
  });

  it('J-more-catalogue-04 #1 the owner criteria setting reads blank as unset, never a default list', () => {
    expect(reviewCriteriaFromEnv(undefined)).toBeNull();
    expect(reviewCriteriaFromEnv('  |  ')).toBeNull();
    expect(reviewCriteriaFromEnv(' TEST one | TEST two ')).toEqual(['TEST one', 'TEST two']);
  });

  it('J-more-catalogue-04 #2 approving alone is refused by name: the approval is not a second founder, nothing changes', async () => {
    await approvedSeller(SELLER, 'TEST seller one');
    const listing = await submit(SELLER, 'TEST alone');
    // Identity answered with an approval the asking founder approved themselves.
    const alone = review(identity({ requesterId: FOUNDER_A, approverId: FOUNDER_A }).consumer);
    await expect(
      alone.decide({ actorId: FOUNDER_A, listingId: listing.id, round: 1, decision: 'approved', reason: APPROVE, ...ids }),
    ).rejects.toMatchObject({ code: 'market.listing_review_approval_mismatch' });
    // And with no approver at all.
    const nobody = review(identity({ requesterId: FOUNDER_A, approverId: null }).consumer);
    await expect(
      nobody.decide({ actorId: FOUNDER_A, listingId: listing.id, round: 1, decision: 'approved', reason: APPROVE, ...ids }),
    ).rejects.toMatchObject({ code: 'market.listing_review_approval_mismatch' });
    // With no approval named, identity is not even asked.
    const { consumer, calls } = twoFounders();
    await expect(
      review(consumer).decide({ actorId: FOUNDER_A, listingId: listing.id, round: 1, decision: 'approved', reason: APPROVE }),
    ).rejects.toMatchObject({ code: 'action_approval.missing' });
    expect(calls).toHaveLength(0);
    expect(await statusOf(listing.id)).toBe('in_review');
    expect(await decisionCount(listing.id)).toBe(0);
    expect(await publicIds()).toEqual([]);
  });

  it('J-more-catalogue-04 #2 an approval for another decision, reason or action does not decide this one', async () => {
    await approvedSeller(SELLER, 'TEST seller one');
    const listing = await submit(SELLER, 'TEST bound');
    const takedownApproval = review(identity({ requesterId: FOUNDER_A, approverId: FOUNDER_B }, 'market.takedown').consumer);
    await expect(
      takedownApproval.decide({ actorId: FOUNDER_A, listingId: listing.id, round: 1, decision: 'approved', reason: APPROVE, ...ids }),
    ).rejects.toMatchObject({ code: 'market.listing_review_approval_mismatch' });
    // The hash binds the round, the decision and the reason.
    const hash = listingReviewPayloadHash({ listingId: listing.id, round: 1, decision: 'approved', reason: APPROVE });
    expect(listingReviewPayloadHash({ listingId: listing.id, round: 2, decision: 'approved', reason: APPROVE })).not.toBe(hash);
    expect(listingReviewPayloadHash({ listingId: listing.id, round: 1, decision: 'rejected', reason: APPROVE })).not.toBe(hash);
    expect(listingReviewPayloadHash({ listingId: listing.id, round: 1, decision: 'approved', reason: REJECT })).not.toBe(hash);
    expect(await statusOf(listing.id)).toBe('in_review');
  });

  it('J-more-catalogue-04 #3 a second founder approves: the listing is approved, in the public list, with an audit row naming both', async () => {
    await approvedSeller(SELLER, 'TEST seller one');
    const listing = await submit(SELLER, 'TEST approved');
    const { consumer, calls } = twoFounders();
    const decided = await review(consumer).decide({
      actorId: FOUNDER_A,
      listingId: listing.id,
      round: 1,
      decision: 'approved',
      reason: APPROVE,
      ...ids,
    });
    expect(decided).toMatchObject({
      listingId: listing.id,
      round: 1,
      decision: 'approved',
      status: 'active',
      actorId: FOUNDER_A,
      approverId: FOUNDER_B,
    });
    expect(calls).toEqual([
      {
        ...ids,
        payloadHash: listingReviewPayloadHash({ listingId: listing.id, round: 1, decision: 'approved', reason: APPROVE }),
        targetService: 'svc-market',
        targetId: listing.id,
        expectedVersion: '1',
      },
    ]);
    expect(await statusOf(listing.id)).toBe('active');
    expect(await publicIds()).toEqual([listing.id]);
    const mine = await commerce.myListings(SELLER, { limit: 50 });
    expect(mine.find((row) => row.id === listing.id)).toMatchObject({ reviewState: 'approved', reviewReason: null });

    const approved = await review(consumer).queue({ state: 'approved', limit: 50 });
    expect(approved.entries.map((e) => e.listingId)).toEqual([listing.id]);
    expect(approved.entries[0]!.audit).toEqual([
      { action: 'approved', round: 1, reason: APPROVE, actorId: FOUNDER_A, approverId: FOUNDER_B, at: decided.decidedAt },
    ]);
    expect((await review(consumer).queue({ state: 'in_review', limit: 50 })).entries).toEqual([]);
    // The decision row keeps the criteria it was decided under.
    const [row] = await sql<Array<{ criteria: string[]; requester_id: string }>>`
      SELECT criteria, requester_id FROM market.listing_review_decisions WHERE listing_id = ${listing.id}
    `;
    expect(row).toEqual({ criteria: CRITERIA, requester_id: FOUNDER_A });
  });

  it('J-more-catalogue-04 #3 the same decision delivered twice is one row; another decision on a decided round is refused', async () => {
    await approvedSeller(SELLER, 'TEST seller one');
    const listing = await submit(SELLER, 'TEST twice');
    const { consumer, calls } = twoFounders();
    const input = { actorId: FOUNDER_A, listingId: listing.id, round: 1, decision: 'approved' as const, reason: APPROVE, ...ids };
    const first = await review(consumer).decide(input);
    const again = await review(consumer).decide(input);
    expect(again).toEqual(first);
    expect(calls).toHaveLength(1);
    expect(await decisionCount(listing.id)).toBe(1);
    await expect(review(consumer).decide({ ...input, decision: 'rejected', reason: REJECT })).rejects.toMatchObject({
      code: 'market.listing_not_in_review',
    });
    expect(await statusOf(listing.id)).toBe('active');
  });

  it('J-more-catalogue-04 #4 a rejection with a reason: the seller sees the reason, the listing is not public and its slot is back', async () => {
    await approvedSeller(SELLER, 'TEST seller one');
    const listing = await submit(SELLER, 'TEST rejected');
    expect((await vendors.slotStatus(SELLER)).held).toBe(1);
    const { consumer } = twoFounders();
    // A reason too short to keep is refused before any approval is spent.
    await expect(
      review(consumer).decide({ actorId: FOUNDER_A, listingId: listing.id, round: 1, decision: 'rejected', reason: 'no', ...ids }),
    ).rejects.toMatchObject({ code: 'market.listing_review_reason_short' });
    const decided = await review(consumer).decide({
      actorId: FOUNDER_A,
      listingId: listing.id,
      round: 1,
      decision: 'rejected',
      reason: REJECT,
      ...ids,
    });
    expect(decided).toMatchObject({ decision: 'rejected', status: 'rejected', reason: REJECT });
    // The seller's own list carries the state and the founders' reason.
    const mine = await commerce.myListings(SELLER, { limit: 50 });
    expect(mine.find((row) => row.id === listing.id)).toMatchObject({ status: 'rejected', reviewState: 'rejected', reviewReason: REJECT });
    // Another seller never sees it, and nobody can buy it.
    await approvedSeller(OTHER_SELLER, 'TEST seller two');
    expect((await commerce.myListings(OTHER_SELLER, { limit: 50 })).map((row) => row.id)).not.toContain(listing.id);
    expect(await publicIds()).toEqual([]);
    expect((await vendors.slotStatus(SELLER)).held).toBe(0);
    const rejected = await review(consumer).queue({ state: 'rejected', limit: 50 });
    expect(rejected.entries[0]!.audit).toMatchObject([{ action: 'rejected', reason: REJECT, actorId: FOUNDER_A, approverId: FOUNDER_B }]);
  });

  it('J-more-catalogue-04 #5 taking down an approved listing: it leaves the public list and its reason shows in the audit', async () => {
    await approvedSeller(SELLER, 'TEST seller one');
    const listing = await submit(SELLER, 'TEST taken down');
    const { consumer } = twoFounders();
    await review(consumer).decide({ actorId: FOUNDER_A, listingId: listing.id, round: 1, decision: 'approved', reason: APPROVE, ...ids });
    expect(await publicIds()).toEqual([listing.id]);

    const takedown = identity({ requesterId: FOUNDER_B, approverId: FOUNDER_A }, 'market.takedown').consumer;
    const down = await commerce.takedownListing(
      {
        actorId: FOUNDER_B,
        actorScope: MARKET_OPS_SCOPE,
        listingId: listing.id,
        reason: TAKEDOWN,
        clientRequestId: 'takedown-1',
        approvalId: 'approval-2',
        operationId: 'operation-2',
      },
      takedown,
    );
    expect(down).toMatchObject({ status: 'taken_down', reason: TAKEDOWN });
    expect(await publicIds()).toEqual([]);
    const mine = await commerce.myListings(SELLER, { limit: 50 });
    expect(mine.find((row) => row.id === listing.id)).toMatchObject({ reviewState: 'taken_down', reviewReason: TAKEDOWN });

    const queue = await review(consumer).queue({ state: 'taken_down', limit: 50 });
    expect(queue.entries.map((e) => e.listingId)).toEqual([listing.id]);
    expect(queue.entries[0]!.audit.map((row) => [row.action, row.reason, row.actorId])).toEqual([
      ['approved', APPROVE, FOUNDER_A],
      ['taken_down', TAKEDOWN, FOUNDER_B],
    ]);
    expect((await review(consumer).queue({ state: 'approved', limit: 50 })).entries).toEqual([]);
  });

  // Catches: the queue's filter or decide's status check widened so a live listing (never submitted) could be decided or
  // rejected off sale; types cannot see a SQL predicate, and the step tests only use submitted listings.
  it('a listing created live (createStrategyListing) is not in the review queue, and a decision on it is refused', async () => {
    await approvedSeller(SELLER, 'TEST seller one');
    const live = await commerce.createListing({
      userId: SELLER,
      title: 'TEST live',
      description: 'TEST live listing',
      offerType: 'subscription',
      assetId: 'USDT',
      price: '10',
      periodSeconds: 2_592_000,
    });
    const { consumer, calls } = twoFounders();
    for (const state of ['in_review', 'approved'] as const) {
      expect((await review(consumer).queue({ state, limit: 50 })).entries).toEqual([]);
    }
    await expect(
      review(consumer).decide({ actorId: FOUNDER_A, listingId: live.id, round: 1, decision: 'rejected', reason: REJECT, ...ids }),
    ).rejects.toMatchObject({ code: 'market.listing_not_in_review' });
    expect(calls).toHaveLength(0);
  });

  // Catches: a migration that drops the append-only trigger, letting a recorded founders' decision be edited after the
  // fact; only a real database shows the trigger, and nothing else writes to this table.
  it('a decision row cannot be rewritten or removed', async () => {
    await approvedSeller(SELLER, 'TEST seller one');
    const listing = await submit(SELLER, 'TEST append only');
    await review(twoFounders().consumer).decide({
      actorId: FOUNDER_A,
      listingId: listing.id,
      round: 1,
      decision: 'approved',
      reason: APPROVE,
      ...ids,
    });
    await expect(sql`UPDATE market.listing_review_decisions SET reason = 'TEST rewritten reason'`).rejects.toThrow(/append-only/);
    await expect(sql`DELETE FROM market.listing_review_decisions`).rejects.toThrow(/append-only/);
  });
});
