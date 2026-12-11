import { randomBytes, randomUUID } from 'node:crypto';
import { createTestDatabase, transaction, type TestDatabase } from '@intafaced/db';
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import { migrateOutreach } from '../db/migrate.js';
import { OutreachCrm } from './crm.js';
import { type OutreachNotificationPort } from './notification-client.js';
import { privacyReadLock } from './privacy.js';

const founders: [string, string] = [randomUUID(), randomUUID()];
const config = {
  founders,
  initialOwnerUserId: founders[0],
  continuationTtlSeconds: 3600,
  timeZone: 'Asia/Makassar',
  businessWeekdays: [1, 2, 3, 4, 5],
  reviewHour: 9,
  reviewMinute: 15,
};
const capture = () => ({
  requestId: randomUUID(),
  continuationToken: randomBytes(32).toString('base64url'),
  contact: {
    name: 'Private prospect',
    email: 'private@example.test',
    organisationName: 'Private organisation',
    interests: ['investor' as const],
    marketingOptIn: false,
  },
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
const beginInput = (preview: Awaited<ReturnType<OutreachCrm['privacy']['preview']>>) => ({
  requestId: randomUUID(),
  canonicalContactId: preview.canonicalContactId,
  expectedCanonicalRevision: preview.canonicalRevision,
  snapshot: preview.snapshot,
  confirmedEntireCluster: true as const,
  reason: 'confirmed_privacy_request' as const,
});
const fixture = () => {
  const receipts = new Map<string, NonNullable<Awaited<ReturnType<OutreachNotificationPort['eraseSubmission']>>>>();
  const eraseSubmission = vi.fn<OutreachNotificationPort['eraseSubmission']>(async (input) => {
    const receipt = receipts.get(input.requestId) ?? { ...input, erasedCount: 1, erasedAt: new Date().toISOString() };
    receipts.set(input.requestId, receipt);
    return receipt;
  });
  const port: OutreachNotificationPort = { configured: true, get: async () => null, send: vi.fn(async () => null), eraseSubmission };
  return { port, eraseSubmission, receipts };
};

describe.runIf(Boolean(process.env.TEST_DATABASE_URL))('founder-controlled cluster privacy on isolated PostgreSQL', () => {
  let db: TestDatabase, crm: OutreachCrm, notify: ReturnType<typeof fixture>;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'ops' });
    await migrateOutreach(db.sql);
  });
  beforeEach(async () => {
    await db.sql`TRUNCATE ops.crm_contacts,ops.crm_organisations,ops.crm_rate_windows,ops.crm_workflow_audit,ops.crm_erasure_intents,ops.crm_erased_requests CASCADE`;
    notify = fixture();
    crm = new OutreachCrm(db.sql, config, undefined, notify.port);
  });
  afterAll(async () => {
    await db.drop();
  });
  const saved = async () => {
    const input = capture(),
      receipt = await crm.capture(input, randomUUID());
    const opportunity = (await crm.listOpportunities({ limit: 100 })).items.find((o) => o.submissionId === receipt.submissionId)!;
    return { input, receipt, opportunity };
  };
  const finish = async (intent: Awaited<ReturnType<OutreachCrm['privacy']['begin']>>) => {
    let current = intent;
    for (let count = 0; current.status !== 'complete' && count < 10; count++)
      current = await crm.privacy.advance(
        { requestId: randomUUID(), intentId: current.intentId, expectedRevision: current.revision },
        founders[0],
      );
    return current;
  };
  it('serializes answer/merge/capture retries against erasure preparation and never freezes a new same-email enquiry', async () => {
    const a = await saved(),
      b = await saved();
    const preview = await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0]);
    const outcomes = await Promise.allSettled([
      crm.privacy.begin(beginInput(preview), founders[0]),
      crm.answer(
        {
          requestId: randomUUID(),
          submissionId: a.receipt.submissionId,
          continuationToken: a.input.continuationToken,
          expectedRevision: 1,
          questionnaire,
        },
        randomUUID(),
      ),
      crm.mergeContacts(
        {
          requestId: randomUUID(),
          sourceContactId: a.opportunity.contactId,
          targetContactId: b.opportunity.contactId,
          sourceExpectedRevision: 1,
          targetExpectedRevision: 1,
          confirmed: true,
          reason: 'Race',
        },
        founders[0],
      ),
      crm.capture(a.input, randomUUID()),
    ]);
    if (outcomes[0]?.status === 'fulfilled') {
      expect(outcomes[1]?.status).toBe('rejected');
      expect(outcomes[2]?.status).toBe('rejected');
      await finish(outcomes[0].value);
    } else {
      expect(['ops.crm.revision_conflict', 'ops.crm.canonical_target_required']).toContain(
        (outcomes[0] as PromiseRejectedResult).reason.code,
      );
      expect((await db.sql`SELECT count(*)::int AS count FROM ops.crm_erasure_intents`)[0]?.count).toBe(0);
    }
    expect((await crm.capture(capture(), randomUUID())).submissionId).not.toBe(a.receipt.submissionId);
    await expect(
      crm.resume({ submissionId: a.receipt.submissionId, continuationToken: 'A'.repeat(43) }, randomUUID()),
    ).rejects.toMatchObject({ code: 'ops.crm.continuation_invalid' });
  });
  it('a preparation waiting behind an actual answer observes the committed revision and requires a fresh preview', async () => {
    const a = await saved();
    const preview = await crm.privacy.preview({ canonicalContactId: a.opportunity.contactId }, founders[0]);
    let unlock: () => void = () => {},
      entered: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = transaction(
      db.sql,
      async (tx) => {
        await privacyReadLock(tx);
        await tx`SELECT id FROM ops.crm_submissions WHERE id=${a.receipt.submissionId} FOR UPDATE`;
        entered();
        await new Promise<void>((resolve) => {
          unlock = resolve;
        });
      },
      { isolation: 'read committed' },
    );
    await ready;
    const answering = crm.answer(
      {
        requestId: randomUUID(),
        submissionId: a.receipt.submissionId,
        continuationToken: a.input.continuationToken,
        expectedRevision: 1,
        questionnaire,
      },
      randomUUID(),
    );
    try {
      await vi.waitFor(
        async () => {
          const blocked =
            await db.sql`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT * FROM ops.crm_submissions%'`;
          expect(blocked.length, 'actual answer row-lock barrier').toBeGreaterThan(0);
        },
        { timeout: 20_000, interval: 10 },
      );
    } catch (error) {
      unlock();
      await held;
      await answering;
      throw error;
    }
    const preparing = crm.privacy.begin(beginInput(preview), founders[0]);
    const refusal = expect(preparing).rejects.toMatchObject({ code: 'ops.crm.revision_conflict' });
    unlock();
    await held;
    await answering;
    await refusal;
    expect((await db.sql`SELECT count(*)::int AS count FROM ops.crm_erasure_intents`)[0]?.count).toBe(0);
    expect(
      (await crm.resume({ submissionId: a.receipt.submissionId, continuationToken: a.input.continuationToken }, randomUUID())).revision,
    ).toBe(2);
  });
});
