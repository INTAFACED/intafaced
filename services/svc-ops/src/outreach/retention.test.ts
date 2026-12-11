import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { migrateOutreach } from '../db/migrate.js';
import { OutreachCrm } from './crm.js';
import type { OutreachNotificationPort } from './notification-client.js';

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
  eraseSubmission: async (input) => ({ ...input, erasedCount: 1, erasedAt: new Date().toISOString() }),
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
  const questionnaire = {
    audience: 'investor' as const,
    version: 1 as const,
    answers: {
      investorType: 'individual' as const,
      participation: 'direct' as const,
      decisionRole: 'decision_maker' as const,
      indicativeContribution: { status: 'undecided' as const },
      timing: 'undecided' as const,
    },
  };

  it('yields a noneligible scan with a committed cursor and continues to a later overdue contact after restart', async () => {
    const saved = [];
    for (let index = 0; index < 7; index++) saved.push(await capture());
    saved.sort((a, b) => a.opportunity.contactId.localeCompare(b.opportunity.contactId));
    now = new Date('2025-02-28T09:15:00Z');
    for (const recent of saved.slice(0, 6))
      await crm.recordInteraction(
        {
          requestId: randomUUID(),
          opportunityId: recent.opportunity.id,
          expectedRevision: 1,
          kind: 'follow_up',
          occurredAt: now.toISOString(),
          evidenceRef: 'fixture-recent-contact-' + recent.receipt.submissionId,
          nextAction: { description: 'Actual reply review', dueAt: '2025-03-01T09:15:00Z' },
          reason: 'Recent actual human contact',
        },
        founders[0]!,
      );
    const overdue = saved[6]!;
    expect(await crm.privacy.runRetentionOnce()).toBe(true);
    await expect(crm.privacy.status({ canonicalContactId: overdue.opportunity.contactId }, founders[0]!)).rejects.toMatchObject({
      code: 'ops.crm.erasure_not_found',
    });
    const [cursor] = await db.sql`SELECT scan_cursor FROM ops.crm_retention_scheduler WHERE singleton`;
    const position = saved.findIndex((row) => row.opportunity.contactId === cursor?.scan_cursor);
    expect(position).toBeGreaterThanOrEqual(0);
    expect(position).toBeLessThan(5);
    crm = new OutreachCrm(db.sql, configuration, () => now, notify);
    for (let step = 0; step < 7; step++) await crm.privacy.runRetentionOnce();
    expect(await crm.privacy.status({ canonicalContactId: overdue.opportunity.contactId }, founders[0]!)).toMatchObject({
      status: 'complete',
      actorKind: 'system',
    });
    for (const recent of saved.slice(0, 6)) expect(await crm.getOpportunity({ opportunityId: recent.opportunity.id })).not.toBeNull();
  });
});
