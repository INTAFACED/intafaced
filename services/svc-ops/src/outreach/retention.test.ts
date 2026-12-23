import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { migrateOutreach } from '../db/migrate.js';
import { OutreachCrm } from './crm.js';
import type { OutreachNotificationPort } from './notification-client.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const founders = [randomUUID(), randomUUID()];
const configuration = {
  founders,
  initialOwnerUserId: founders[0],
  continuationTtlSeconds: 2592000,
  timeZone: 'Asia/Makassar',
  businessWeekdays: [1, 2, 3, 4, 5],
  reviewHour: 9,
  reviewMinute: 15,
  retention: { publishedPolicy: 'six_calendar_months_v1', automationEnabled: true },
};
const notify: OutreachNotificationPort = {
  configured: true,
  get: async () => null,
  send: async () => null,
  eraseSubmission: async (input) => ({ ...input, erasedCount: 1, erasedAt: new Date(TEST_NOW_MS).toISOString() }),
};

describe.runIf(Boolean(process.env.TEST_DATABASE_URL))('approved outreach retention on isolated PostgreSQL', () => {
  let db: TestDatabase;
  let now: Date;
  let crm: OutreachCrm;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'ops' });
    await migrateOutreach(db.sql);
  });
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    await db.sql`TRUNCATE ops.crm_contacts,ops.crm_organisations,ops.crm_rate_windows,ops.crm_workflow_audit,ops.crm_erasure_intents,ops.crm_erased_requests,ops.crm_retention_reviews,ops.crm_retention_scheduler CASCADE`;
    now = new Date('2024-08-31T09:15:00.000Z');
    crm = new OutreachCrm(db.sql, configuration, () => now, notify);
  });
  const capture = async () => {
    const input = {
      requestId: randomUUID(),
      continuationToken: randomBytes(32).toString('base64url'),
      contact: { name: 'Retention fixture', email: 'retention@example.test', interests: ['investor' as const], marketingOptIn: false },
    };
    const receipt = await crm.capture(input, randomUUID());
    const opportunity = (await crm.listOpportunities({ limit: 100 })).items.find((row) => row.submissionId === receipt.submissionId)!;
    return { input, receipt, opportunity };
  };

  const beginDue = async (contactId: string) => {
    const preview = await crm.privacy.preview({ canonicalContactId: contactId }, founders[0]!);
    return crm.privacy.begin(
      {
        requestId: randomUUID(),
        canonicalContactId: contactId,
        expectedCanonicalRevision: preview.canonicalRevision,
        snapshot: preview.snapshot,
        confirmedEntireCluster: true,
        reason: 'approved_retention_policy',
      },
      founders[0]!,
    );
  };
  const reviewInput = (contactId: string) => ({
    requestId: randomUUID(),
    canonicalContactId: contactId,
    expectedCanonicalRevision: 1,
    expectedReviewRevision: 0,
    state: 'active' as const,
    evidenceRef: 'fixture-discussion-review',
    reason: 'Founder verified an ongoing discussion',
  });

  it('refuses one millisecond before calendar expiry and leaves open stages subject to expiry', async () => {
    const saved = await capture();
    now = new Date('2025-02-28T09:14:59.999Z');
    await expect(beginDue(saved.opportunity.contactId)).rejects.toMatchObject({ code: 'ops.crm.retention_not_due' });
    now = new Date('2025-02-28T09:15:00.000Z');
    await expect(beginDue(saved.opportunity.contactId)).resolves.toMatchObject({ status: 'pending_notify' });
  });
  it('active reviews expire at 30 days and exact founder retries do not renew them', async () => {
    const saved = await capture();
    now = new Date('2025-02-28T09:15:00Z');
    const input = reviewInput(saved.opportunity.contactId);
    const review = await crm.privacy.retentionReview(input, founders[0]!);
    expect(review).toMatchObject({ reviewedBy: founders[0], expiresAt: '2025-03-30T09:15:00.000Z' });
    await expect(beginDue(saved.opportunity.contactId)).rejects.toMatchObject({ code: 'ops.crm.retention_not_due' });
    now = new Date('2025-03-29T09:15:00Z');
    expect(await crm.privacy.retentionReview(input, founders[0]!)).toEqual(review);
    await expect(crm.privacy.retentionReview(input, founders[1]!)).rejects.toMatchObject({ code: 'ops.crm.idempotency_conflict' });
    await expect(crm.privacy.retentionReview({ ...input, requestId: randomUUID() }, founders[0]!)).rejects.toMatchObject({
      code: 'ops.crm.revision_conflict',
    });
    now = new Date('2025-03-30T09:15:00Z');
    await expect(beginDue(saved.opportunity.contactId)).resolves.toMatchObject({ status: 'pending_notify' });
  });
  it('a future clock refuses deletion and persists the actual failed scheduler invocation', async () => {
    await capture();
    now = new Date('2024-08-30T09:15:00Z');
    await expect(crm.privacy.runRetentionOnce()).rejects.toMatchObject({ code: 'ops.crm.retention_clock_invalid' });
    expect(await crm.privacy.retentionStatus(founders[0]!)).toMatchObject({ lastSweepAt: '2024-08-30T09:15:00.000Z' });
    expect((await crm.listOpportunities({ limit: 100 })).items).toHaveLength(1);
  });
});
