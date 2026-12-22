import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { type OutreachCaptureInput } from '@intafaced/contracts';
import { migrateOutreach } from '../db/migrate.js';
import { OutreachCrm } from './crm.js';
import { nextReviewAt, outreachConfigSchema } from './config.js';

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
const token = () => randomBytes(32).toString('base64url');
const contact = {
  name: 'Prospect',
  email: 'prospect@example.test',
  interests: ['investor' as const],
  marketingOptIn: false,
  organisationName: 'Prospect organisation',
};
const captureInput = (): OutreachCaptureInput => ({ requestId: randomUUID(), continuationToken: token(), contact });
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
const enabled = Boolean(process.env.TEST_DATABASE_URL);
describe.runIf(enabled)('durable outreach PostgreSQL boundary', () => {
  let db: TestDatabase;
  let crm: OutreachCrm;
  let now: Date;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'ops' });
    await migrateOutreach(db.sql);
  });
  beforeEach(async () => {
    await db.sql`TRUNCATE ops.crm_contacts,ops.crm_organisations,ops.crm_rate_windows CASCADE`;
    now = new Date('2026-10-09T14:00:00Z');
    crm = new OutreachCrm(db.sql, config, () => now);
  });
  afterAll(async () => {
    await db.drop();
  });
  it('same-email public captures create separate contacts and preserve original data', async () => {
    const a = captureInput(),
      b = { ...captureInput(), contact: { ...contact, name: 'Another claimant' } };
    await crm.capture(a, 'ip');
    await crm.capture(b, 'ip');
    const rows = await db.sql`SELECT record FROM ops.crm_contacts`;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.record.name).sort()).toEqual(['Another claimant', 'Prospect']);
    expect(rows.every((r) => r.record.platformIdentity === null && r.record.emailEvidence.status === 'unverified')).toBe(true);
  });
  it('deduplicates concurrent capture and authenticates before replay', async () => {
    const input = captureInput();
    const receipts = await Promise.all([crm.capture(input, 'ip'), crm.capture(input, 'ip')]);
    expect(receipts[0]).toEqual(receipts[1]);
    expect(await crm.capture({ ...input, requestId: input.requestId.toUpperCase() }, 'ip')).toEqual(receipts[0]);
    expect(await db.sql`SELECT id FROM ops.crm_submissions`).toHaveLength(1);
    await expect(crm.capture({ ...input, continuationToken: token() }, 'ip')).rejects.toMatchObject({
      code: 'ops.crm.continuation_invalid',
    });
    await expect(crm.capture({ ...input, contact: { ...contact, name: 'Changed' } }, 'ip')).rejects.toMatchObject({
      code: 'ops.crm.idempotency_conflict',
    });
    const database = await db.sql`SELECT record,capability_hash FROM ops.crm_submissions`;
    const requests = await db.sql`SELECT result,fingerprint FROM ops.crm_requests`;
    expect(JSON.stringify([database, requests])).not.toContain(input.continuationToken);
  });
  it('rejects wrong and expired continuation without returning saved answers', async () => {
    const input = captureInput(),
      receipt = await crm.capture(input, 'ip');
    await expect(crm.resume({ submissionId: receipt.submissionId, continuationToken: token() }, 'ip')).rejects.toMatchObject({
      code: 'ops.crm.continuation_invalid',
    });
    now = new Date(now.getTime() + 3600000);
    await expect(
      crm.resume({ submissionId: receipt.submissionId, continuationToken: input.continuationToken }, 'ip'),
    ).rejects.toMatchObject({ code: 'ops.crm.continuation_invalid' });
    await expect(crm.capture(input, 'ip')).rejects.toMatchObject({ code: 'ops.crm.continuation_invalid' });
  });
  it('only selected audiences can answer and concurrent independent requests detect revisions', async () => {
    const input = captureInput(),
      receipt = await crm.capture(input, 'ip');
    const a = {
      requestId: randomUUID(),
      submissionId: receipt.submissionId,
      continuationToken: input.continuationToken,
      expectedRevision: 1,
      questionnaire,
    };
    const results = await Promise.allSettled([crm.answer(a, 'ip'), crm.answer({ ...a, requestId: randomUUID() }, 'ip')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected).toMatchObject({ reason: { code: 'ops.crm.revision_conflict' } });
    await expect(
      crm.answer(
        {
          ...a,
          requestId: randomUUID(),
          expectedRevision: 2,
          questionnaire: {
            audience: 'partner',
            version: 1,
            answers: { expertise: 'testing', contribution: 'help', relationship: 'collaboration', timing: 'undecided' },
          },
        },
        'ip',
      ),
    ).rejects.toMatchObject({ code: 'ops.crm.audience_not_selected' });
  });
  it('lists stable keyset pages with literal search and audience/owner filters', async () => {
    for (let n = 0; n < 5; n++) await crm.capture({ ...captureInput(), contact: { ...contact, name: `Prospect ${n}` } }, 'ip');
    const one = await crm.listOpportunities({ limit: 2, audience: 'investor', ownerUserId: founders[0] });
    const two = await crm.listOpportunities({ limit: 2, cursor: one.nextCursor! });
    const three = await crm.listOpportunities({ limit: 2, cursor: two.nextCursor! });
    expect(new Set([...one.items, ...two.items, ...three.items].map((r) => r.id)).size).toBe(5);
    expect(three.nextCursor).toBeNull();
    expect(one.contacts.map((c) => c.id).sort()).toEqual(one.items.map((o) => o.contactId).sort());
    expect(three.contacts).toHaveLength(1);
    for (const page of [one, two, three]) {
      expect(page.submissions.map((s) => s.submissionId).sort()).toEqual([...new Set(page.items.map((o) => o.submissionId))].sort());
      expect(page.submissions.every((s) => s.completedAt === null && s.organisationName === 'Prospect organisation')).toBe(true);
    }
    expect((await crm.listOpportunities({ limit: 10, query: 'no match' })).submissions).toEqual([]);
    expect((await crm.listOpportunities({ limit: 10, query: 'no match' })).contacts).toEqual([]);
    expect((await crm.listOpportunities({ limit: 10, query: '%' })).items).toHaveLength(0);
    expect((await crm.listOpportunities({ limit: 10, query: 'Prospect 3' })).items).toHaveLength(1);
    await expect(crm.listOpportunities({ limit: 10, cursor: 'invalid' })).rejects.toMatchObject({ code: 'ops.crm.cursor_invalid' });
  });
  it('failed guesses consume durable abuse budget', async () => {
    for (let n = 0; n < 30; n++)
      await expect(crm.resume({ submissionId: randomUUID(), continuationToken: token() }, 'attacker')).rejects.toMatchObject({
        code: 'ops.crm.continuation_invalid',
      });
    await expect(crm.resume({ submissionId: randomUUID(), continuationToken: token() }, 'attacker')).rejects.toMatchObject({
      code: 'ops.crm.rate_limited',
    });
  });
  it('database refuses activity history updates and deletes', async () => {
    await crm.capture(captureInput(), 'ip');
    const rows = await db.sql`SELECT id FROM ops.crm_activities`;
    await expect(db.sql`UPDATE ops.crm_activities SET record=record WHERE id=${rows[0]!.id}`).rejects.toMatchObject({
      message: 'ops.crm.activity_immutable',
    });
    await expect(db.sql`DELETE FROM ops.crm_activities WHERE id=${rows[0]!.id}`).rejects.toMatchObject({
      message: 'ops.crm.activity_immutable',
    });
  });
});
describe('explicit configuration and schedule', () => {
  it('storage and founder/schedule configuration refuse instead of reporting capture', async () => {
    await expect(new OutreachCrm(null, config).capture(captureInput(), 'ip')).rejects.toMatchObject({
      code: 'ops.crm.storage_unconfigured',
    });
  });
  it('normalizes founder UUID casing before duplicates and owner membership', () => {
    const parsed = outreachConfigSchema.parse({
      ...config,
      founders: [founders[0].toUpperCase(), founders[1]],
      initialOwnerUserId: founders[0].toUpperCase(),
    });
    expect(parsed.founders).toEqual(founders);
    expect(parsed.initialOwnerUserId).toBe(founders[0]);
    expect(outreachConfigSchema.safeParse({ ...config, founders: [founders[0], founders[0].toUpperCase()] }).success).toBe(false);
  });
  it('DST gaps move to earliest valid clock on that business date and folds choose first occurrence', () => {
    const sunday = { ...config, timeZone: 'America/New_York', businessWeekdays: [7], reviewHour: 2, reviewMinute: 30 };
    expect(nextReviewAt(new Date('2026-03-07T17:00:00Z'), sunday)).toBe('2026-03-08T07:00:00.000Z');
    expect(nextReviewAt(new Date('2026-10-31T16:00:00Z'), { ...sunday, reviewHour: 1 })).toBe('2026-11-01T05:30:00.000Z');
    expect(() => nextReviewAt(new Date('2011-12-29T12:00:00Z'), { ...config, timeZone: 'Pacific/Apia', businessWeekdays: [5] })).toThrow(
      'ops.crm.schedule_unavailable',
    );
  });
  it('next business day uses configured local clock', () => {
    expect(nextReviewAt(new Date('2026-10-09T14:00:00Z'), config)).toBe('2026-10-12T01:15:00.000Z');
    expect(nextReviewAt(new Date('2026-10-12T18:00:00Z'), config)).toBe('2026-10-14T01:15:00.000Z');
  });
});
