import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { OutreachCaptureInput } from '@intafaced/contracts';
import { migrateOutreach } from '../db/migrate.js';
import { OutreachCrm } from './crm.js';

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
  it('failed guesses consume durable abuse budget', async () => {
    for (let n = 0; n < 30; n++)
      await expect(crm.resume({ submissionId: randomUUID(), continuationToken: token() }, 'attacker')).rejects.toMatchObject({
        code: 'ops.crm.continuation_invalid',
      });
    await expect(crm.resume({ submissionId: randomUUID(), continuationToken: token() }, 'attacker')).rejects.toMatchObject({
      code: 'ops.crm.rate_limited',
    });
  });
});
